import { initializeApp, cert } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import type { ServiceAccount } from "firebase-admin/app";
import dotenv from "dotenv";

dotenv.config();

if (!process.env.FIREBASE_PROJECT_ID)
  throw new Error("Missing FIREBASE_PROJECT_ID");
if (!process.env.FIREBASE_CLIENT_EMAIL)
  throw new Error("Missing FIREBASE_CLIENT_EMAIL");
if (!process.env.FIREBASE_PRIVATE_KEY)
  throw new Error("Missing FIREBASE_PRIVATE_KEY");

const projectId = process.env.FIREBASE_PROJECT_ID!;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL!;
const privateKey = process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n");

const serviceAccount: ServiceAccount = {
  projectId,
  clientEmail,
  privateKey,
};

const app = initializeApp({
  credential: cert(serviceAccount),
  projectId,
  storageBucket: `${projectId}.firebasestorage.app`,
});

const storage = getStorage(app);

export const getStorageInstance = () => storage;

export const testStorageConnection = async () => {
  try {
    const bucket = getStorageInstance().bucket();
    const file = bucket.file("health-check/test.txt");
    await file.save("Firebase Storage OK");
    const [exists] = await file.exists();
    if (exists) {
      console.log("Firebase Storage initialized and writable");
    } else {
      console.error("Test file not found, something went wrong");
    }
    await file.delete();
  } catch (err) {
    console.error("Firebase Storage connection failed:", err);
  }
};
