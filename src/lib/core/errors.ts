export type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "CONSTRAINT"
  | "CART_CONFLICT"
  | "CART_EMPTY"
  | "RESTAURANT_CLOSED"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "CONFIRM_AGAIN"
  | "CONFIRM_BEFORE_ORDER"
  | "ORDER_STATE"
  | "RATE_LIMITED"
  | "UPSTREAM";

export class AppError extends Error {
  code: ErrorCode;
  status: number;
  details?: unknown;
  hint?: string;

  constructor(code: ErrorCode, message: string, opts: { status?: number; details?: unknown; hint?: string } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = opts.status ?? statusFor(code);
    this.details = opts.details;
    this.hint = opts.hint;
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details, hint: this.hint };
  }
}

function statusFor(code: ErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "NOT_FOUND":
      return 404;
    case "CONSTRAINT":
    case "CART_CONFLICT":
    case "CART_EMPTY":
    case "RESTAURANT_CLOSED":
    case "CONFIRMATION_REQUIRED":
    case "CONFIRMATION_EXPIRED":
    case "CONFIRMATION_USED":
    case "CART_CHANGED":
    case "CONFIRM_AGAIN":
    case "CONFIRM_BEFORE_ORDER":
    case "ORDER_STATE":
      return 409;
    case "RATE_LIMITED":
      return 429;
    case "UPSTREAM":
      return 502;
    default:
      return 400;
  }
}
