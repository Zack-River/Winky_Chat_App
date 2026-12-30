import { PrismaPg } from '@prisma/adapter-pg';

export const databaseAdapter = (address: string): PrismaPg => new PrismaPg({ connectionString: address, max: 10 });
