import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable failure codes reported on the tool result. */
export type TenderCheckErrorCode =
  | 'TENDER_CHECK_UNSUPPORTED_FORMAT'
  | 'TENDER_CHECK_UNREADABLE'
  | 'TENDER_CHECK_NO_TEXT'
  | 'TENDER_CHECK_TOO_LARGE'
  | 'TENDER_CHECK_NOT_CONFIGURED'
  | 'TENDER_CHECK_UNAUTHORIZED'
  | 'TENDER_CHECK_SERVICE_UNAVAILABLE'
  | 'TENDER_CHECK_ALL_FAILED'

/** An expected, user-actionable failure of the tender check tool. */
export class TenderCheckError extends HarnessError {
  constructor(message: string, code: TenderCheckErrorCode, options?: { cause?: unknown }) {
    super(message, code, options)
    this.name = 'TenderCheckError'
  }
}
