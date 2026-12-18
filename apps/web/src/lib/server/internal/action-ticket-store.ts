import { TicketStore } from '@wbfm/core/services';

let sharedStore: TicketStore | null = null;

/** v7.10 Task 0：core 进程内唯一 RouteTicket 存储（后续由签票/GuardedToolExecutor 链路共享） */
export function getActionTicketStore(): TicketStore {
  if (!sharedStore) sharedStore = new TicketStore();
  return sharedStore;
}

/** 仅测试：替换/重置共享 TicketStore，避免用例间串票 */
export function setActionTicketStoreForTest(store: TicketStore | null): void {
  sharedStore = store;
}
