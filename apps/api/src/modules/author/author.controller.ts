import { Request, Response, NextFunction } from 'express';
import { requireUser } from '../../middlewares/authenticate.js';
import { AuthorService } from './author.service.js';
import { updateAuthorProfileSchema } from '../papers/validations/paper.validation.js';
import { HttpStatus, ErrorCode } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';

export class AuthorController {
  public static async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = requireUser(req).id;
      if (!userId) {
        throw new AppError('Unauthorized', HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED);
      }

      const profile = await AuthorService.getProfile(userId);
      res.status(HttpStatus.OK).json({
        success: true,
        data: profile,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async updateProfile(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = requireUser(req).id;
      if (!userId) {
        throw new AppError('Unauthorized', HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED);
      }

      const validated = updateAuthorProfileSchema.parse(req.body);
      const profile = await AuthorService.updateProfile(userId, validated);

      res.status(HttpStatus.OK).json({
        success: true,
        message: 'Author profile updated successfully.',
        data: profile,
      });
    } catch (error) {
      next(error);
    }
  }
}
