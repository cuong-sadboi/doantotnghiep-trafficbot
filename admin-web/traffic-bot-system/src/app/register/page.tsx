'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { register, saveAccessToken } from '@/lib/auth-client';

export default function RegisterPage() {
  const router = useRouter();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    if (new TextEncoder().encode(password).length > 72) {
      setError('Mật khẩu dài tối đa 72 byte.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp');
      return;
    }

    setIsLoading(true);

    try {
      const authData = await register({
        name: username,
        email,
        password,
      });

      saveAccessToken(authData.accessToken);
      router.push('/analytics');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Register failed';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-shell auth-dark flex items-center justify-center px-4 py-16">
      <div className="auth-card w-full max-w-2xl p-8 sm:p-10">
        <div className="mb-6">
          <p className="auth-kicker">Tạo tài khoản</p>
          <h1 className="auth-title mt-2 text-3xl font-bold">Đăng ký</h1>
        </div>

        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="auth-label" htmlFor="username">
                Tên đăng nhập
              </label>
              <input
                id="username" maxLength={100}
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="auth-input"
                placeholder="Nhập tên đăng nhập"
                required
              />
            </div>
            <div>
              <label className="auth-label" htmlFor="email">
                Email
              </label>
              <input
                id="email" maxLength={255}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="auth-input"
                placeholder="Nhập địa chỉ email"
                required
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="auth-label" htmlFor="password">
                Mật khẩu (ít nhất 8 ký tự)
              </label>
              <input
                id="password"
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="auth-input"
                placeholder="Nhập mật khẩu"
                required
              />
            </div>
            <div>
              <label className="auth-label" htmlFor="confirmPassword">
                Nhập lại mật khẩu
              </label>
              <input
                id="confirmPassword"
                type="password"
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="auth-input"
                placeholder="Nhập lại mật khẩu"
                required
              />
            </div>
          </div>

          {error && <p className="auth-error">{error}</p>}

          <button
            type="submit"
            disabled={isLoading}
            className="auth-btn disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? 'Đang xử lý...' : 'Đăng ký'}
          </button>
        </form>

        <p className="mt-8 text-center text-sm text-slate-600">
          Đã có tài khoản?{' '}
          <Link className="auth-link" href="/login">
            Đăng nhập
          </Link>
        </p>
      </div>
    </div>
  );
}
