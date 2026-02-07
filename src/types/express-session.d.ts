import "express-session";

declare module "express-session" {
  interface SessionData {
    access_token?: string;
    expires_at?: number;
  }
}
