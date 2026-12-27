import { ZodError } from "zod";
import { CommerceError, type User } from "./commerce";

/** Wraps a REST handler: expected errors become JSON with a stable code, others are logged and hidden. */
export function route<C = unknown>(handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      if (error instanceof CommerceError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
      if (error instanceof ZodError || error instanceof SyntaxError) {
        const message = error instanceof ZodError ? error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") : "Body is not valid JSON";
        return Response.json({ error: { code: "INVALID_INPUT", message } }, { status: 400 });
      }
      console.error(error);
      return Response.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, { status: 500 });
    }
  };
}

/** The user without internal columns such as password_hash. */
export function publicUser(u: User) {
  return { name: u.name, email: u.email, city: u.city, area: u.area, address: u.address, diet: u.diet, allergens: u.allergens, budget: u.budget };
}
export type PublicUser = ReturnType<typeof publicUser>;
