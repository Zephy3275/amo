"use server";
// THROWAWAY (NEXT-STEPS-NEON.md B0). Sign-up/in/out and per-user seed for /spike.
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/server";
import { errText, probeJwts, spikeClient } from "./checks";

const back = (msg: string): never => redirect(`/spike?msg=${encodeURIComponent(msg)}`);
const field = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

export async function spikeSignUp(formData: FormData) {
  const email = field(formData, "email");
  const { error } = await getAuth().signUp.email({
    email,
    password: field(formData, "password"),
    name: email.split("@")[0],
  });
  back(error ? `sign-up failed: ${error.status} ${error.message}` : `signed up and signed in as ${email}`);
}

export async function spikeSignIn(formData: FormData) {
  const email = field(formData, "email");
  const { error } = await getAuth().signIn.email({ email, password: field(formData, "password") });
  back(error ? `sign-in failed: ${error.status} ${error.message}` : `signed in as ${email}`);
}

export async function spikeSignOut() {
  const { error } = await getAuth().signOut();
  back(error ? `sign-out failed: ${error.status} ${error.message}` : "signed out");
}

/** Inserts this user's sample rows through the Data API (as the user, so RLS applies). */
export async function spikeSeedMine() {
  let msg: string;
  try {
    const { data: session } = await getAuth().getSession();
    const probes = await probeJwts(session?.session?.token);
    const jwt = probes.find((p) => p.jwt)?.token ?? null;
    const { data, error } = await spikeClient(jwt).rpc("spike_seed_mine");
    msg = error ? `seed failed: ${error.message}` : data === 1 ? "sample rows added" : "you already had sample rows";
  } catch (e) {
    msg = `seed threw ${errText(e)}`;
  }
  back(msg);
}
