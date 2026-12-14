/** 同 prop 新 attempt 会替换 operation；旧 abort 不能删除新请求。 */
export interface PropLoadOperation {
  owns(): boolean;
  close(): void;
}

export class PropLoadOperations {
  private readonly owners = new Map<string, symbol>();

  begin(id: string, signal: AbortSignal | undefined, cancelRequest: () => void): PropLoadOperation {
    const token = Symbol(id);
    this.owners.set(id, token);
    const owns = () => this.owners.get(id) === token;
    const cancel = () => { if (owns()) cancelRequest(); };
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    return {
      owns,
      close: () => {
        signal?.removeEventListener('abort', cancel);
        if (owns()) this.owners.delete(id);
      },
    };
  }
}
