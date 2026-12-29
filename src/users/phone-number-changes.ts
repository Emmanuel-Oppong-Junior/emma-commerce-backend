import { Prisma } from '../generated/prisma/client';
import { BUILD_DIALECT } from '../prisma/dialects/build-dialect';
import { DatabaseDialect } from '../prisma/dialects/database-dialect';

type Db = Prisma.TransactionClient;

/**
 * Updates of a user's own row. A changed phone number is no longer verified (P3-B.1): its verification
 * (phoneVerifiedAt, phoneVerifiedNumber) is cleared, whatever the update sets for it. On PostgreSQL the trigger
 * User_phone_change_clears_verification does it, so `update` only runs the write; on MySQL (ADR-0018 §6) the current
 * number is read under the row lock and compared, on the write's transaction (nested in `db` when that is one).
 */
export interface PhoneNumberChanging {
  update<T>(
    db: Db,
    userId: string,
    data: Prisma.UserUpdateInput,
    write: (db: Db, data: Prisma.UserUpdateInput) => Promise<T>,
  ): Promise<T>;
}

const postgresPhones: PhoneNumberChanging = {
  update: (db, _userId, data, write) => write(db, data),
};

const mysqlPhones: PhoneNumberChanging = {
  update(db, userId, data, write) {
    const next =
      typeof data.phoneNumber === 'object' && data.phoneNumber !== null ? data.phoneNumber.set : data.phoneNumber;
    if (next === undefined) return write(db, data);
    return db.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ phoneNumber: string | null }[]>(
        Prisma.sql`SELECT "phoneNumber" FROM "User" WHERE "id" = ${userId} FOR UPDATE`,
      );
      const changed = current !== undefined && current.phoneNumber !== next;
      return write(tx, changed ? { ...data, phoneVerifiedAt: null, phoneVerifiedNumber: null } : data);
    });
  },
};

export function phoneNumberChangingFor(dialect: DatabaseDialect): PhoneNumberChanging {
  return dialect === 'postgresql' ? postgresPhones : mysqlPhones;
}

export const PhoneNumberChanges = phoneNumberChangingFor(BUILD_DIALECT);
