// Shared types for the Policy Agenda sign-on (SPEC 5.9). No runtime code that touches a server.

/** Who is looking at a position, as far as signing it goes. */
export type SignOnViewer =
  /** Supabase is not configured: preview mode has no sign-in, so nobody can sign. */
  | { kind: 'preview' }
  /**
   * Signed out, or signed in without a verified organization to sign for, or with one whose
   * profile is not public (IRS status not active, or hidden or merged by an admin).
   */
  | { kind: 'visitor' }
  /**
   * A member or admin of a verified organization (the can_sign_on rule in the migrations) whose
   * profile the public can see.
   */
  | { kind: 'member'; orgName: string; signed: boolean };

/** What the sign-on form shows after a submit. */
export type SignOnFormState =
  | { status: 'idle' }
  | { status: 'success'; message: string }
  | { status: 'error'; message: string };

export const SIGN_ON_IDLE: SignOnFormState = { status: 'idle' };

/** The server action behind the Sign on button, in the shape useActionState expects. */
export type SignOnAction = (state: SignOnFormState, formData: FormData) => Promise<SignOnFormState>;
