import { Router } from 'express'
import * as authController from '../controllers/authController'
import { requireAuth } from '../middleware/auth'
import { authRateLimiter } from '../middleware/rateLimit'
import { validate } from '../middleware/validate'
import { loginSchema, signupSchema } from '../schemas/auth'

export const authRouter = Router()

authRouter.post('/signup', authRateLimiter, validate('body', signupSchema), authController.signup)
authRouter.post('/login', authRateLimiter, validate('body', loginSchema), authController.login)
authRouter.post('/logout', authController.logout)
authRouter.get('/me', requireAuth, authController.me)
