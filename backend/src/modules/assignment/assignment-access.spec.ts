import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from 'src/model/schemas/user.schema';
import { fakeModel, newId } from '../../../test/helpers/fake-model';
import { AssignmentAccess } from './assignment-access';

describe('AssignmentAccess', () => {
  const memberId = newId();
  const openId = newId();
  const draftId = newId();
  const as = (role: Role, userId = memberId) => ({ userId, role });
  const assignments = [
    { _id: openId, status: 'open', lecturerIds: [memberId] },
    { _id: draftId, status: 'draft', lecturerIds: [memberId] },
  ];
  const access = new AssignmentAccess(fakeModel(assignments));

  it('lets a lecturer of the assignment and an admin manage it', async () => {
    for (const user of [as(Role.LECTURE), as(Role.ADMIN, newId())]) {
      for (const id of [openId, draftId]) {
        expect(String((await access.findManageable(user, id))._id)).toBe(id);
      }
    }
  });

  it('gives 403 on an open assignment and 404 on a draft to another lecturer', async () => {
    const other = as(Role.LECTURE, newId());
    await expect(access.findManageable(other, openId)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(access.findManageable(other, draftId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('takes the rights away from a listed lecturer who lost the role', async () => {
    const demoted = as(Role.USER);
    expect(access.canManage(demoted, assignments[0] as any)).toBe(false);
    await expect(access.findManageable(demoted, openId)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(access.findManageable(demoted, draftId)).rejects.toThrow(
      NotFoundException,
    );
  });
});
