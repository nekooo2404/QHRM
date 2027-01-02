import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';

interface PgLikeError {
  code?: string;
  constraint?: string;
  detail?: string;
  cause?: PgLikeError;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        response.status(status).json({ statusCode: status, message: body });
      } else {
        response.status(status).json(body);
      }
      return;
    }

    const pgErr = (exception as PgLikeError)?.cause ?? (exception as PgLikeError);
    const pgCode = typeof pgErr?.code === 'string' ? pgErr.code : undefined;

    if (pgCode === '22P02') {
      response.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'INVALID_IDENTIFIER',
        message: 'Định dạng mã định danh (UUID) hoặc dữ liệu đầu vào không hợp lệ.',
      });
      return;
    }

    if (pgCode === '23505') {
      response.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        code: 'DUPLICATE_RESOURCE',
        message: 'Dữ liệu đã tồn tại hoặc xung đột với bản ghi hiện có.',
      });
      return;
    }

    if (pgCode === '23503') {
      response.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        code: 'INVALID_REFERENCE',
        message: 'Tham chiếu dữ liệu liên kết không tồn tại hoặc đang được sử dụng.',
      });
      return;
    }

    const errMsg = exception instanceof Error ? exception.message : String(exception);
    console.error(`[GlobalExceptionFilter] ${request?.method ?? 'REQ'} ${request?.url ?? ''} ->`, errMsg);

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Hệ thống gặp sự cố tạm thời. Vui lòng thử lại sau.',
    });
  }
}
