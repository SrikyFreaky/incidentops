import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useSignup } from '../hooks/useAuth'
import { signupSchema } from '../schemas/auth'
import type { SignupFormValues } from '../schemas/auth'

export function SignupForm() {
  const signup = useSignup()
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { email: '', password: '', displayName: '' },
  })

  return (
    <form className="form" onSubmit={handleSubmit((values) => signup.mutate(values))} noValidate aria-label="Sign up">
      <div className="form-field">
        <label htmlFor="signup-display-name">Display name</label>
        <input id="signup-display-name" className="input" {...register('displayName')} />
        {errors.displayName && (
          <p role="alert" className="field-error">
            {errors.displayName.message}
          </p>
        )}
      </div>

      <div className="form-field">
        <label htmlFor="signup-email">Email</label>
        <input id="signup-email" type="email" className="input" {...register('email')} />
        {errors.email && (
          <p role="alert" className="field-error">
            {errors.email.message}
          </p>
        )}
      </div>

      <div className="form-field">
        <label htmlFor="signup-password">Password</label>
        <input id="signup-password" type="password" className="input" {...register('password')} />
        {errors.password && (
          <p role="alert" className="field-error">
            {errors.password.message}
          </p>
        )}
      </div>

      {signup.isError && (
        <p role="alert" className="field-error">
          {signup.error.message}
        </p>
      )}

      <button type="submit" className="btn btn-primary btn-block" disabled={signup.isPending}>
        Sign up
      </button>
    </form>
  )
}
