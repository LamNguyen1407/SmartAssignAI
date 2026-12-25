import { AccountService } from 'src/modules/me/account.service';

// Cho test không nói về việc xoá tài khoản: mọi tài khoản đều còn.
export const everyAccountExists = {
  provide: AccountService,
  useValue: {
    confirmWrite: async () => undefined,
  } as unknown as AccountService,
};
