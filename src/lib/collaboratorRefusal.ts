// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A collaborator write the driver refused after reading the product fresh (v0.59.2). Its message is
 * shown to the user as it stands. `members` is the map the refusal read, when there was one, so the
 * Sharing panel can replace the list it opened with.
 */
export class CollaboratorRefusal extends Error {
  readonly members: Record<string, string> | null;

  constructor(message: string, members: Record<string, string> | null = null) {
    super(message);
    this.name = 'CollaboratorRefusal';
    this.members = members;
  }
}

export const NOT_A_MEMBER = 'This person is no longer a member of this product.';
export const ONLY_OWNER_CHANGES_ROLES = 'Only the owner can change roles.';
export const PRODUCT_NOT_FOUND = 'Product not found.';

// Leave (v0.60.3). Lower case: each is the reason inside "You couldn’t leave “‹name›”: ‹reason›."
export const LEAVE_NOT_A_MEMBER = 'you are no longer a member of it';
export const LEAVE_IS_OWNER = 'you are its owner';
