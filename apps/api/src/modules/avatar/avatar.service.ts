import { randomUUID } from 'node:crypto';

import { AVATAR_ID_PATTERN, ErrorCode } from '@scheduler/shared';

import { AppError, ServiceUnavailableError, UnauthorizedError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { normalizeAvatar } from '../../lib/media/avatar-image';
import type { MediaPort, StoredFile } from '../../lib/media/media-port';
import type { UserRecord, UserRepository } from '../auth/user.repository';
import type { ProfileRepository } from '../profile/profile.repository';
import type { AuthContext } from '../sessions/auth-context';

const AVATAR_CONTENT_TYPE = 'image/webp';

export interface AvatarServiceDeps {
  media: MediaPort;
  users: Pick<UserRepository, 'findById'>;
  profiles: Pick<ProfileRepository, 'setAvatar'>;
  /** Object-key prefix in the bucket (STORAGE_AVATAR_PREFIX). */
  prefix: string;
  logger: Logger;
  now?: () => Date;
}

/**
 * Avatars go through the API: it checks the upload, re-encodes it (normalizeAvatar) and stores
 * only that result, under a key it chose. Ids are `<user id>/<uuid>.webp`; the bucket stays private
 * and `read` serves them.
 */
export function createAvatarService({
  media,
  users,
  profiles,
  prefix,
  logger,
  now = () => new Date(),
}: AvatarServiceDeps) {
  const keyOf = (avatarId: string) => `${prefix}/${avatarId}`;
  /** Ids from an earlier storage provider were never in this bucket. */
  const isStored = (avatarId: string | null): avatarId is string =>
    avatarId !== null && AVATAR_ID_PATTERN.test(avatarId);

  async function destroyQuietly(avatarId: string, userId: string) {
    try {
      await media.destroy(keyOf(avatarId));
    } catch (error) {
      logger.warn({ err: error, userId, avatarId }, 'Could not delete an avatar from storage');
    }
  }

  async function currentUser(auth: AuthContext): Promise<UserRecord> {
    const user = await users.findById(auth.userId);
    if (user === null) throw new UnauthorizedError();
    return user;
  }

  return {
    async upload(auth: AuthContext, body: Uint8Array): Promise<UserRecord> {
      const image = await normalizeAvatar(body);
      if (image === null) {
        throw new AppError(
          ErrorCode.UNSUPPORTED_MEDIA,
          400,
          'Use a JPG, PNG or WebP image of at least 128×128 px and at most 5 MB',
        );
      }

      const avatarId = `${auth.userId}/${randomUUID()}.webp`;
      try {
        await media.put(keyOf(avatarId), { body: image, contentType: AVATAR_CONTENT_TYPE });
      } catch (error) {
        logger.error({ err: error, userId: auth.userId }, 'Could not store an avatar');
        throw new ServiceUnavailableError('Could not save the photo right now, try again', {
          expose: true,
        });
      }

      const previous = (await currentUser(auth)).avatarPublicId;
      const version = Math.floor(now().getTime() / 1000);
      const user = await profiles.setAvatar(auth.userId, avatarId, version);
      if (isStored(previous) && previous !== avatarId) await destroyQuietly(previous, auth.userId);
      logger.info({ event: 'avatar.updated', userId: auth.userId }, 'Avatar updated');
      return user;
    },

    /** A stored avatar by id; null for anything else (unknown ids, path tricks). */
    async read(avatarId: string): Promise<StoredFile | null> {
      if (!isStored(avatarId)) return null;
      const file = await media.get(keyOf(avatarId));
      return file === null ? null : { body: file.body, contentType: AVATAR_CONTENT_TYPE };
    },

    /** Account deletion: the stored photo goes too (best effort; the account goes either way). */
    async discard(userId: string): Promise<void> {
      const avatarId = (await users.findById(userId))?.avatarPublicId ?? null;
      if (isStored(avatarId)) await destroyQuietly(avatarId, userId);
    },

    /**
     * Deletes from storage first: if that fails the reference is kept (503, retry), instead of
     * leaving a stored image that nothing points to any more.
     */
    async remove(auth: AuthContext): Promise<UserRecord> {
      const previous = (await currentUser(auth)).avatarPublicId;
      if (isStored(previous)) {
        try {
          await media.destroy(keyOf(previous));
        } catch (error) {
          logger.error({ err: error, userId: auth.userId }, 'Could not delete the avatar');
          throw new ServiceUnavailableError('Could not remove the avatar right now, try again', {
            expose: true,
          });
        }
      }
      return profiles.setAvatar(auth.userId, null, null);
    },
  };
}

export type AvatarService = ReturnType<typeof createAvatarService>;
