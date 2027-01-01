import { Prisma } from '@prisma/client';

/** Many shops already write the city at the end of their address, so it is added only when missing. */
export const shopAddress = (s: { address_line: string; city: string }) =>
  s.address_line.includes(s.city) ? s.address_line : `${s.address_line}, ${s.city}`;

/** The same for raw queries that join `providers p`. */
export const SHOP_ADDRESS = Prisma.sql`CASE WHEN strpos(p.address_line, p.city) > 0 THEN p.address_line ELSE p.address_line || ', ' || p.city END`;
