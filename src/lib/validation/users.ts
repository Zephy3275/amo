import { z } from "zod";
import { checkbox, id, optionalId, requiredText } from "./common";

export const roles = ["owner", "manager", "staff_sales", "staff_ops", "customer"] as const;

export const createUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email({ error: "Enter a valid e-mail" })),
    password: z.string().min(8, "At least 8 characters").max(72),
    full_name: requiredText("Full name", 120),
    role: z.enum(roles, { error: "Choose a role" }),
    facility_id: optionalId,
  })
  .refine((v) => !(v.role === "staff_sales" || v.role === "staff_ops") || !!v.facility_id, {
    path: ["facility_id"],
    message: "Staff accounts need a facility",
  });

export const updateProfileSchema = z
  .object({
    id,
    full_name: requiredText("Full name", 120),
    role: z.enum(roles, { error: "Choose a role" }),
    facility_id: optionalId,
    active: checkbox,
  })
  .refine((v) => !(v.role === "staff_sales" || v.role === "staff_ops") || !!v.facility_id, {
    path: ["facility_id"],
    message: "Staff accounts need a facility",
  });
