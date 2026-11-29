import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI);

let db;
let connectionPromise;

const connectDB = async () => {
  if (db) {
    return db;
  }

  if (!connectionPromise) {
    connectionPromise = (async () => {
      try {
        await client.connect();

        db = client.db(process.env.MONGODB_DB_NAME);

        await db.collection("reviews").createIndex(
          { itemId: 1, customerId: 1 },
          { unique: true }
        );

        console.log("MongoDB Connected Successfully!");
        console.log("Reviews unique index created successfully!");

        return db;
      } catch (error) {
        connectionPromise = null;
        console.error("MongoDB Connection Failed:", error.message);
        throw error;
      }
    })();
  }

  return connectionPromise;
};

const getDB = () => {
  if (!db) {
    throw new Error("Database is not connected.");
  }

  return db;
};

export { connectDB, getDB, client };