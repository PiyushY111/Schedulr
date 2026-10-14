import { randomBytes } from 'node:crypto';

import type { EventKind, EventVisibility, Prisma } from '@scheduler/db';
import { eventLocationsSchema } from '@scheduler/shared';
import type { EventTypeUpdate, Location, SettingsRow } from '@scheduler/shared';

import { lockOwner } from '../../lib/db';
import type { Database } from '../../lib/db';
import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import { defined } from '../../lib/defined';
import type { Logger } from '../../lib/logger';

import { SETTINGS_FIELDS, settingsRowOf } from './event-settings.repository';
import { LISTED } from './listed';

/** What the owner's event-type pages show: hidden (Phase 11 D1) types never reach them. */
export type ListedKind = Exclude<EventKind, 'ONE_OFF'>;
export type ListedVisibility = Exclude<EventVisibility, 'HIDDEN'>;

export interface EventTypeRecord {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  durations: number[];
  defaultDuration: number;
  kind: ListedKind;
  visibility: ListedVisibility;
  color: string;
  locations: Location[];
  position: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** For the booking URL. */
  ownerUsername: string;
}

export interface EventTypeWithSettingsRecord extends EventTypeRecord {
  settings: SettingsRow;
}

/**
 * A fixed slug, or a rule that picks one from the owner's live slugs under `prefix`. The rule runs
 * inside the write's owner lock, so concurrent creates never choose the same slug.
 */
export type SlugChoice = string | { prefix: string; pick: (taken: readonly string[]) => string };

export interface NewEventType {
  slug: SlugChoice;
  title: string;
  description: string | null;
  durations: number[];
  defaultDuration: number;
  visibility: ListedVisibility;
  color: string;
  locations: Location[];
}

/** Phase 11 (D1): the hidden event type behind a one-off meeting or a poll. */
export interface NewHiddenEventType {
  title: string;
  durationMin: number;
  locations: Location[];
}

/** The slug is used by another live event type of the owner (the partial unique index decided). */
export class SlugTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('Slug taken', options);
    this.name = 'SlugTakenError';
  }
}

/**
 * Every method is scoped by `ownerId` and ignores soft-deleted rows: another owner's or a deleted
 * event type behaves as missing (null).
 */
export interface EventTypeRepository {
  list(ownerId: string): Promise<EventTypeRecord[]>;
  findById(ownerId: string, id: string): Promise<EventTypeWithSettingsRecord | null>;
  /** Live slugs starting with `prefix` (case-insensitive), for picking a free one. */
  slugsStartingWith(ownerId: string, prefix: string): Promise<string[]>;
  /** Placed last, with default settings. @throws SlugTakenError */
  create(ownerId: string, eventType: NewEventType): Promise<EventTypeWithSettingsRecord>;
  /** @throws SlugTakenError */
  update(ownerId: string, id: string, patch: EventTypeUpdate): Promise<EventTypeRecord | null>;
  setActive(ownerId: string, id: string, active: boolean): Promise<EventTypeRecord | null>;
  /** Copies the row and settings, inactive, placed last. @throws SlugTakenError */
  duplicate(
    ownerId: string,
    id: string,
    copy: { slug: SlugChoice; title: string },
  ): Promise<EventTypeWithSettingsRecord | null>;
  softDelete(ownerId: string, id: string): Promise<boolean>;
  /** Null when `ids` is not exactly the owner's live event types. */
  reorder(ownerId: string, ids: readonly string[]): Promise<EventTypeRecord[] | null>;
  /** Phase 11: a HIDDEN, ONE_OFF event type with default settings and a random slug. */
  createHidden(ownerId: string, eventType: NewHiddenEventType): Promise<{ id: string }>;
}

const SLUG_INDEX = 'event_types_owner_slug_active';
const LIVE = LISTED;
/** Hidden slugs never collide with the owner's (the live-slug index skips HIDDEN rows). */
const HIDDEN_SLUG_BYTES = 12;
const hiddenSlug = () => `hidden-${randomBytes(HIDDEN_SLUG_BYTES).toString('hex')}`;

const EVENT_TYPE_FIELDS = {
  id: true,
  slug: true,
  title: true,
  description: true,
  durations: true,
  defaultDuration: true,
  kind: true,
  visibility: true,
  color: true,
  locations: true,
  position: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { username: true } },
} as const satisfies Prisma.EventTypeSelect;

const WITH_SETTINGS = { ...EVENT_TYPE_FIELDS, settings: { select: SETTINGS_FIELDS } } as const;
const LIST_ORDER = [
  { position: 'asc' },
  { createdAt: 'asc' },
] as const satisfies Prisma.EventTypeOrderByWithRelationInput[];

type Row = Prisma.EventTypeGetPayload<{ select: typeof EVENT_TYPE_FIELDS }>;
type RowWithSettings = Prisma.EventTypeGetPayload<{ select: typeof WITH_SETTINGS }>;

/** Stored JSON is only ever written through the schema; anything else reads as "no location". */
const locationsOf = (stored: Prisma.JsonValue): Location[] =>
  eventLocationsSchema.safeParse(stored).data ?? [];

/** Every query here filters with LISTED; a hidden row reaching this is a bug. */
function listed({ kind, visibility, id }: Pick<Row, 'kind' | 'visibility' | 'id'>) {
  if (kind === 'ONE_OFF' || visibility === 'HIDDEN')
    throw new Error(`Hidden event type ${id} reached an owner-facing query`);
  return { kind, visibility };
}

const recordOf = ({ owner, locations, ...row }: Row): EventTypeRecord => ({
  ...row,
  ...listed(row),
  locations: locationsOf(locations),
  ownerUsername: owner.username,
});

function withSettingsOf({ settings, ...row }: RowWithSettings): EventTypeWithSettingsRecord {
  // Created together in one transaction; a missing row would be a bug.
  if (settings === null) throw new Error(`Event type ${row.id} has no settings row`);
  return { ...recordOf(row), settings: settingsRowOf(settings) };
}

const sameSet = (live: readonly string[], ids: readonly string[]) => {
  const wanted = new Set(ids);
  return (
    wanted.size === ids.length && live.length === ids.length && live.every((id) => wanted.has(id))
  );
};

async function nextPosition(tx: Prisma.TransactionClient, ownerId: string): Promise<number> {
  const last = await tx.eventType.aggregate({ where: { ownerId }, _max: { position: true } });
  return (last._max.position ?? -1) + 1;
}

export function createEventTypeRepository(prisma: Database, logger?: Logger): EventTypeRepository {
  async function guardSlug<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const translated = translateDbError(error, logger);
      if (dbConstraintOf(translated) === SLUG_INDEX) throw new SlugTakenError({ cause: error });
      throw translated;
    }
  }

  const liveSlugs = async (tx: Prisma.TransactionClient, ownerId: string, prefix: string) =>
    (
      await tx.eventType.findMany({
        where: { ownerId, ...LIVE, slug: { startsWith: prefix } },
        select: { slug: true },
      })
    ).map((row) => row.slug);

  const chooseSlug = async (tx: Prisma.TransactionClient, ownerId: string, choice: SlugChoice) =>
    typeof choice === 'string' ? choice : choice.pick(await liveSlugs(tx, ownerId, choice.prefix));

  const findLive = (tx: Prisma.TransactionClient, ownerId: string, id: string) =>
    tx.eventType.findFirst({ where: { id, ownerId, ...LIVE }, select: EVENT_TYPE_FIELDS });

  async function updateLive(
    ownerId: string,
    id: string,
    data: Prisma.EventTypeUpdateManyMutationInput,
  ) {
    const { count } = await prisma.eventType.updateMany({ where: { id, ownerId, ...LIVE }, data });
    if (count === 0) return null;
    const row = await findLive(prisma, ownerId, id);
    return row === null ? null : recordOf(row);
  }

  return {
    list: async (ownerId) =>
      (
        await prisma.eventType.findMany({
          where: { ownerId, ...LIVE },
          select: EVENT_TYPE_FIELDS,
          orderBy: LIST_ORDER,
        })
      ).map(recordOf),

    async findById(ownerId, id) {
      const row = await prisma.eventType.findFirst({
        where: { id, ownerId, ...LIVE },
        select: WITH_SETTINGS,
      });
      return row === null ? null : withSettingsOf(row);
    },

    slugsStartingWith: (ownerId, prefix) => liveSlugs(prisma, ownerId, prefix),

    create: (ownerId, { slug, locations, ...eventType }) =>
      guardSlug(() =>
        prisma.$transaction(async (tx) => {
          await lockOwner(tx, ownerId);
          const row = await tx.eventType.create({
            data: {
              ...eventType,
              locations: locations,
              slug: await chooseSlug(tx, ownerId, slug),
              ownerId,
              position: await nextPosition(tx, ownerId),
              settings: { create: {} },
            },
            select: WITH_SETTINGS,
          });
          return withSettingsOf(row);
        }),
      ),

    update: (ownerId, id, patch) => guardSlug(() => updateLive(ownerId, id, defined(patch))),

    setActive: (ownerId, id, active) => updateLive(ownerId, id, { active }),

    duplicate: (ownerId, id, copy) =>
      guardSlug(() =>
        prisma.$transaction(async (tx) => {
          await lockOwner(tx, ownerId);
          const source = await tx.eventType.findFirst({
            where: { id, ownerId, ...LIVE },
            select: {
              description: true,
              durations: true,
              defaultDuration: true,
              kind: true,
              visibility: true,
              color: true,
              locations: true,
              settings: { select: SETTINGS_FIELDS },
            },
          });
          if (source === null) return null;
          const { settings, locations, ...fields } = source;
          const row = await tx.eventType.create({
            data: {
              ...fields,
              title: copy.title,
              slug: await chooseSlug(tx, ownerId, copy.slug),
              // Copied as stored (M6): the copy offers the same places.
              locations: locations as Prisma.InputJsonValue,
              ownerId,
              active: false,
              position: await nextPosition(tx, ownerId),
              settings: { create: settings ?? {} },
            },
            select: WITH_SETTINGS,
          });
          return withSettingsOf(row);
        }),
      ),

    async softDelete(ownerId, id) {
      // The partial unique index ignores deleted rows, so the slug is free again. Positions of
      // the others are not renumbered (gaps are fine).
      const { count } = await prisma.eventType.updateMany({
        where: { id, ownerId, ...LIVE },
        data: { deletedAt: new Date(), active: false },
      });
      return count > 0;
    },

    reorder: (ownerId, ids) =>
      prisma.$transaction(async (tx) => {
        await lockOwner(tx, ownerId);
        const live = await tx.eventType.findMany({
          where: { ownerId, ...LIVE },
          select: { id: true },
        });
        if (
          !sameSet(
            live.map((row) => row.id),
            ids,
          )
        )
          return null;
        await tx.$executeRaw`
          UPDATE event_types AS e
          SET position = (o.ord - 1)::int, updated_at = now()
          FROM unnest(${[...ids]}::uuid[]) WITH ORDINALITY AS o(id, ord)
          WHERE e.id = o.id AND e.owner_id = ${ownerId}::uuid AND e.deleted_at IS NULL`;
        const rows = await tx.eventType.findMany({
          where: { ownerId, ...LIVE },
          select: EVENT_TYPE_FIELDS,
          orderBy: LIST_ORDER,
        });
        return rows.map(recordOf);
      }),

    createHidden: (ownerId, { title, durationMin, locations }) =>
      prisma.$transaction(async (tx) => {
        await lockOwner(tx, ownerId);
        return tx.eventType.create({
          data: {
            ownerId,
            slug: hiddenSlug(),
            title,
            durations: [durationMin],
            defaultDuration: durationMin,
            kind: 'ONE_OFF',
            visibility: 'HIDDEN',
            locations,
            position: await nextPosition(tx, ownerId),
            settings: { create: {} },
          },
          select: { id: true },
        });
      }),
  };
}
