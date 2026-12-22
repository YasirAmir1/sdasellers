import React, { useEffect, useState } from 'react';
import { ArrowLeft, Building2, Eye, EyeOff, KeyRound, Lock, Terminal, User as UserIcon } from 'lucide-react';
import { ApiError, FirestoreDiagnostic, api } from '../services/apiClient';
import { AppUser } from '../types';
import { LoginSkeleton } from './Skeleton';

interface LoginScreenProps {
  onAuthenticated: (token: string, user: AppUser) => void;
  sessionNotice?: string | null;
  checkingSession?: boolean;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onAuthenticated,
  sessionNotice,
  checkingSession = false,
}) => {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<FirestoreDiagnostic | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const checkAuthStatus = React.useCallback(async () => {
    setCheckingStatus(true);
    setErrorMsg(null);
    setDiagnostic(null);
    try {
      const res = await api.getAuthStatus();
      setNeedsAdminSetup(res.needsAdminSetup);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      console.error('[Auth Status Error]', {
        code: apiErr?.code ?? (err as { code?: string | number } | null)?.code ?? 'UNKNOWN',
        status: apiErr?.status ?? 0,
        message: err instanceof Error ? err.message : String(err),
        ...(apiErr?.firestoreDiagnostic ? { details: apiErr.firestoreDiagnostic.details } : {}),
      });
      setNeedsAdminSetup(false);
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بقاعدة البيانات.');
      setDiagnostic(apiErr?.firestoreDiagnostic ?? null);
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setDiagnostic(null);
    setLoading(true);
    try {
      const res = await api.login({ username: username.trim(), password });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      if (!apiErr || apiErr.status !== 401) {
        console.error('[Login Error]', {
          code: apiErr?.code ?? (err as { code?: string | number } | null)?.code ?? 'UNKNOWN',
          status: apiErr?.status ?? 0,
          message: err instanceof Error ? err.message : String(err),
          ...(apiErr?.firestoreDiagnostic ? { details: apiErr.firestoreDiagnostic.details } : {}),
        });
      }
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
      setDiagnostic(apiErr?.firestoreDiagnostic ?? null);
    } finally {
      setLoading(false);
    }
  };

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setDiagnostic(null);
    if (password.length < 4) {
      setErrorMsg('كلمة المرور يجب أن تكون 4 أحرف على الأقل.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('كلمة المرور وتأكيدها غير متطابقتين.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.setupAdmin({
        username: username.trim(),
        displayName: displayName.trim() || 'مدير النظام (Kallah-Iraq)',
        password,
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      console.error('[Admin Setup Error]', {
        code: apiErr?.code ?? (err as { code?: string | number } | null)?.code ?? 'UNKNOWN',
        status: apiErr?.status ?? 0,
        message: err instanceof Error ? err.message : String(err),
        ...(apiErr?.firestoreDiagnostic ? { details: apiErr.firestoreDiagnostic.details } : {}),
      });
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إنشاء حساب الادمن.');
      setDiagnostic(apiErr?.firestoreDiagnostic ?? null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 flex flex-col justify-center p-3 sm:p-6 lg:p-8">
      <div className="max-w-5xl w-full mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Right Column (RTL first on laptop, below compact banner on mobile): Username & Password Auth */}
        <div className="lg:col-span-6 p-5 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/kallah_branch_1241x930_125762b1.jpg"
                alt="شعار كالة للمبيعات"
                className="w-14 h-10 rounded-lg object-cover object-[42%_26%] border border-slate-200 dark:border-slate-700 shadow-sm shrink-0"
              />
              <div>
                <span className="font-display font-bold text-xl text-slate-900 dark:text-slate-100 block leading-tight">
                  Kallah-Iraq
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  إدارة المبيعات · Kallah-Iraq
                </span>
              </div>
            </div>

            {sessionNotice && !errorMsg && (
              <div
                role="status"
                className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200"
              >
                {sessionNotice}
              </div>
            )}

            {checkingStatus || checkingSession ? (
              <LoginSkeleton />
            ) : needsAdminSetup ? (
              <form onSubmit={handleSetupAdmin} className="space-y-4">
                <div className="space-y-1.5">
                  <h1 className="font-display font-extrabold text-xl sm:text-2xl text-slate-900 dark:text-slate-100">
                    تعيين حساب الادمن لأول مرة
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    أنشئ اسم المستخدم وكلمة المرور الخاصة بمدير النظام (الادمن). بعد ذلك يمكنك إضافة حسابات المندوبين من لوحة الإدارة.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    الاسم الكامل للمدير
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="مثال: مدير Kallah-Iraq"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    اسم المستخدم للادمن (بالإنجليزية)
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="yasir_admin"
                      className="w-full pr-9 pl-3 py-2.5 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      كلمة المرور
                    </label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      تأكيد كلمة المرور
                    </label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      dir="ltr"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPassword}
                    onChange={(e) => setShowPassword(e.target.checked)}
                    className="accent-teal-700"
                  />
                  <span>إظهار كلمة المرور</span>
                </label>

                {errorMsg && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-2"
                  >
                    <div className="font-medium leading-relaxed">{errorMsg}</div>
                    {diagnostic && (
                      <div className="p-2.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-red-200/80 dark:border-red-900/70 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                        <div className="flex items-center gap-1.5 font-bold text-red-800 dark:text-red-300">
                          <Terminal className="w-3.5 h-3.5 shrink-0" />
                          <span>التشخيص التقني للمطور: {diagnostic.categoryLabel}</span>
                        </div>
                        <div dir="ltr" className="font-mono text-[10px] text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-2 py-1 rounded">
                          projectId=&quot;{diagnostic.projectId}&quot; · db=&quot;{diagnostic.databaseId}&quot; · code={String(diagnostic.code)} · reason={diagnostic.category}
                        </div>
                        <div className="leading-relaxed">{diagnostic.developerSummary}</div>
                        <div className="text-slate-600 dark:text-slate-400 leading-relaxed">{diagnostic.developerHint}</div>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 px-5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{loading ? 'جاري التهيئة...' : 'حفظ حساب الادمن والدخول'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <h1 className="font-display font-extrabold text-2xl text-slate-900 dark:text-slate-100">
                    تسجيل الدخول إلى النظام
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    أدخل اسم المستخدم وكلمة المرور المحددة من قبل الادمن للدخول إلى لوحة المبيعات.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    اسم المستخدم
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      dir="ltr"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="username"
                      className="w-full pr-9 pl-3 py-2.5 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pr-9 pl-10 py-2.5 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-2.5"
                  >
                    <div className="font-medium leading-relaxed">{errorMsg}</div>
                    {diagnostic && (
                      <div className="p-2.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-red-200/80 dark:border-red-900/70 space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                        <div className="flex items-center gap-1.5 font-bold text-red-800 dark:text-red-300">
                          <Terminal className="w-3.5 h-3.5 shrink-0" />
                          <span>التشخيص التقني للمطور: {diagnostic.categoryLabel}</span>
                        </div>
                        <div dir="ltr" className="font-mono text-[10px] text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-2 py-1 rounded break-all">
                          projectId=&quot;{diagnostic.projectId}&quot; · db=&quot;{diagnostic.databaseId}&quot; · code={String(diagnostic.code)} · reason={diagnostic.category}
                        </div>
                        <div className="leading-relaxed">{diagnostic.developerSummary}</div>
                        <div className="text-slate-600 dark:text-slate-400 leading-relaxed">{diagnostic.developerHint}</div>
                        {diagnostic.details && (
                          <div dir="ltr" className="font-mono text-[10px] text-slate-500 dark:text-slate-400 break-all pt-0.5">
                            {diagnostic.details}
                          </div>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={checkAuthStatus}
                      className="text-xs font-semibold underline hover:no-underline cursor-pointer"
                    >
                      إعادة فحص الاتصال بقاعدة البيانات
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 px-5 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-3 cursor-pointer"
                >
                  <span>{loading ? 'جاري التحقق...' : 'دخول للنظام'}</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>

          <div className="flex items-center justify-center pt-4 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400 text-center">
              تصميم وبرمجة المهندس ياسر عامر المعجون
            </span>
          </div>
        </div>

        {/* Visual Column: compact header banner on mobile, full side panel on laptop */}
        <div className="lg:col-span-6 relative h-40 sm:h-52 lg:h-auto lg:min-h-[500px] bg-slate-900 order-first lg:order-last">
          {!imgFailed ? (
            <img
              src="/assets/aistudio/kallah_branch_1241x930_125762b1.jpg"
              alt="مركز مبيعات ومستودعات Kallah-Iraq"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-800 to-teal-950 flex flex-col items-center justify-center p-6 text-center text-white">
              <Building2 className="w-12 h-12 text-teal-400 mb-2" />
              <div className="font-display font-bold text-lg sm:text-xl">Kallah-Iraq Sales App</div>
              <div className="text-xs sm:text-sm text-slate-300 mt-1">مخازن ومبيعات Kallah-Iraq</div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent flex flex-col justify-end p-5 sm:p-8 text-white">
            <div className="font-display font-bold text-base sm:text-lg lg:text-xl leading-snug">
              منظومة مستقلة لإدارة المندوبين والفواتير والديون في Kallah-Iraq
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
