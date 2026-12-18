/** v7.10 Task 0：action-tickets 输入校验错误与代码（外迁守 300 行门禁） */

export const ACTION_TICKET_VALIDATION_CODES = [
  'invalid_grant_input',
  'duplicate_grant_id',
  'invalid_ticket_input',
  'duplicate_ticket_id',
] as const;

export type ActionTicketValidationCode =
  (typeof ACTION_TICKET_VALIDATION_CODES)[number];

/** 输入校验/重复标识错误（构造期/签发期抛出，非状态迁移结果） */
export class ActionTicketValidationError extends Error {
  readonly code: ActionTicketValidationCode;

  constructor(code: ActionTicketValidationCode, message: string) {
    super(message);
    this.name = 'ActionTicketValidationError';
    this.code = code;
  }
}
