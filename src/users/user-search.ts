import { Prisma } from '../generated/prisma/client';
import { normaliseGhanaPhone } from '../commons/phone/ghana-phone';
import { caseInsensitive } from '../prisma/dialects/case-insensitive';

// Staff customer search (P11-C.1): the users filter as a caller types it.

const PHONE_SEPARATORS = /[\s\-.()]/g;

/** Account phones are stored in E.164, so a Ghana number typed in any form is compared in that form. */
export function phoneNumberFilter(phone: string): Prisma.UserWhereInput {
  const typed = phone.replace(PHONE_SEPARATORS, '');
  return { phoneNumber: normaliseGhanaPhone(typed) ?? typed };
}

/** Every word of the text in the name, in any order and ignoring case: "Nana Appiah" finds "Nana Yaw Appiah". */
export function nameFilter(name: string): Prisma.UserWhereInput {
  // Prisma passes `contains` to ILIKE unescaped, so % and _ would match anything.
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[\\%_]/g, '\\$&'));
  const contains = (word: string): Prisma.UserWhereInput => ({ name: caseInsensitive({ contains: word }) });
  if (words.length <= 1) return contains(words[0] ?? name);
  return { AND: words.map(contains) };
}
