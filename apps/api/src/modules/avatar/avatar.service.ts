import { randomUUID } from 'node:crypto';

import {
  AVATAR_FORMATS,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_DIMENSION,
  ErrorCode,
} from '@scheduler/shared';
import type { AvatarComplete } from '@scheduler/shared';

import {
  AppError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { MediaPort, MediaResource, SignedUpload } from '../../lib/media/media-port';
import type { UserRecord, UserRepository } from '../auth/user.repository';
import type { ProfileRepository } from '../profile/profile.repository';
import type { AuthContext } from '../sessions/auth-context';

/** Cloudinary versions are the upload's unix time; older receipts are refused. */
const MAX_UPLOAD_AGE_SEC = 10 * 60;
const UUID_SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FORMATS: ReadonlySet<string> = new Set(AVATAR_FORMATS);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isAcceptable = ({ format, bytes, width, height }: MediaResource) =>
  FORMATS.has(format) &&
  bytes <= AVATAR_MAX_BYTES &&
  width >= AVATAR_MIN_DIMENSION &&
  height >= AVATAR_MIN_DIMENSION &&
  width <= AVATAR_MAX_DIMENSION &&
  height <= AVATAR_MAX_DIMENSION;

export interface AvatarServiceDeps {
  media: MediaPort;
  users: Pick<UserRepository, 'findById'>;
  profiles: Pick<ProfileRepository, 'setAvatar'>;
  folder: string;
  logger: Logger;
  now?: () => Date;
}

/**
 * Signed direct upload (decision D7): the browser sends the file straight to Cloudinary with a
 * signature the API made for a path it chose; `complete` then proves the upload and checks it.
 */
export function createAvatarService({
  media,
  users,
  profiles,
  folder,
  logger,
  now = () => new Date(),
}: AvatarServiceDeps) {
  const nowSec = () => Math.floor(now().getTime() / 1000);
  const ownPath = (userId: string) =>
    new RegExp(`^${escapeRegExp(folder)}/${escapeRegExp(userId)}/${UUID_SEGMENT}$`);

  async function destroyQuietly(publicId: string, userId: string) {
    try {
      await media.destroy(publicId);
    } catch (error) {
      logger.warn(
        { err: error, userId, publicId },
        'Could not delete an avatar from media storage',
      );
    }
  }

  async function currentUser(auth: AuthContext): Promise<UserRecord> {
    const user = await users.findById(auth.userId);
    if (user === null) throw new UnauthorizedError();
    return user;
  }

  return {
    createUploadSignature(auth: AuthContext): SignedUpload {
      return media.signUpload({
        publicId: `${folder}/${auth.userId}/${randomUUID()}`,
        timestamp: nowSec(),
      });
    },

    async complete(auth: AuthContext, receipt: AvatarComplete): Promise<UserRecord> {
      if (!ownPath(auth.userId).test(receipt.publicId)) {
        throw new ValidationError('This upload does not belong to you');
      }
      if (!media.verifyUpload(receipt)) throw new ValidationError('Upload could not be verified');
      if (nowSec() - receipt.version > MAX_UPLOAD_AGE_SEC) {
        throw new ValidationError('Upload expired, please try again');
      }

      const resource = await media.getResource(receipt.publicId);
      if (resource === null) throw new ValidationError('Upload not found');
      if (!isAcceptable(resource)) {
        await destroyQuietly(receipt.publicId, auth.userId);
        throw new AppError(
          ErrorCode.UNSUPPORTED_MEDIA,
          400,
          'Use a JPG, PNG or WebP image of at least 128×128 px and at most 5 MB',
        );
      }

      const previous = (await currentUser(auth)).avatarPublicId;
      const user = await profiles.setAvatar(auth.userId, receipt.publicId, receipt.version);
      if (previous !== null && previous !== receipt.publicId) {
        await destroyQuietly(previous, auth.userId);
      }
      logger.info({ event: 'avatar.updated', userId: auth.userId }, 'Avatar updated');
      return user;
    },

    /**
     * Deletes from storage first: if that fails the reference is kept (503, retry), instead of
     * leaving a public image that nothing points to any more.
     */
    async remove(auth: AuthContext): Promise<UserRecord> {
      const previous = (await currentUser(auth)).avatarPublicId;
      if (previous !== null) {
        try {
          await media.destroy(previous);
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
