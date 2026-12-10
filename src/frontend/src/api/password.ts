/** Self-service password change for the logged-in user. */

import { request } from "./client";

/** Change the caller's password; the server clears the must-change flag. */
export async function changeMyPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await request<unknown>("/auth/change-password", {
    method: "POST",
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
}
