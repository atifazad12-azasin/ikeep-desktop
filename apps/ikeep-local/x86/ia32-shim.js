// 32-bit build only: Prisma ka native engine 32-bit par nahi chalta, is liye driver adapter (pg) use hota hai.
const client = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");

const Base = client.PrismaClient;
client.PrismaClient = class extends Base {
  constructor(options = {}) {
    super({ ...options, adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  }
};
