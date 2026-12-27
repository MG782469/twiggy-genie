import { ZodError } from "zod";
import { asRefusal, type User } from "./commerce";

/** Wraps a REST handler: expected errors become JSON with a stable code, others are logged and hidden. */
export function route<C = unknown>(handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      const refusal = asRefusal(error);
      if (refusal) return Response.json({ error: { code: refusal.code, message: refusal.message } }, { status: refusal.status });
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
