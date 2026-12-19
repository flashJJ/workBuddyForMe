import { TicketStore } from '@wbfm/core/services';

const ACTION_TICKET_STORE_GLOBAL_KEY = '__WBFM_ACTION_TICKET_STORE__' as const;
type ActionTicketStoreHolder = { [ACTION_TICKET_STORE_GLOBAL_KEY]?: TicketStore | null };
function storeHolder(): ActionTicketStoreHolder {
  return globalThis as ActionTicketStoreHolder;
}

/** v7.10 Task 0：core 进程内唯一 RouteTicket 存储（Next standalone 多 chunk 经 globalThis 共享） */
export function getActionTicketStore(): TicketStore {
  const holder = storeHolder();
  if (!holder[ACTION_TICKET_STORE_GLOBAL_KEY]) {
    holder[ACTION_TICKET_STORE_GLOBAL_KEY] = new TicketStore();
  }
  return holder[ACTION_TICKET_STORE_GLOBAL_KEY]!;
}

/** 仅测试：替换/重置共享 TicketStore，避免用例间串票 */
export function setActionTicketStoreForTest(store: TicketStore | null): void {
  storeHolder()[ACTION_TICKET_STORE_GLOBAL_KEY] = store;
}
