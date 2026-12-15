export class AppError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return '알 수 없는 오류가 발생했습니다. 다시 시도해 주세요.';
}
