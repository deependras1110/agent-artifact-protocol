import { ERROR_CODES, type ErrorCode, type ErrorData } from "@aap/interface";

export class AapError extends Error {
  readonly data: ErrorData;
  constructor(code: ErrorCode, message: string, more: Omit<ErrorData, "code"> = {}) {
    super(message);
    this.data = { code, ...more };
  }
  toRpc() {
    return { code: ERROR_CODES[this.data.code], message: this.message, data: this.data };
  }
}
