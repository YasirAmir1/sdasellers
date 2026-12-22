import { api } from './apiClient';

export async function printDbDiagnostic() {
  try {
    console.group('🔥 [Kallah-Iraq] Backend API & DB Health Diagnostic');
    const health = await api.getHealth();
    console.log('✅ Backend API /api/health succeeded:', health);
    console.groupEnd();
  } catch (err: unknown) {
    const errorObj = err as { name?: string; status?: number; code?: string; message?: string };
    if (errorObj?.status === 429) {
      console.warn('⚠️ [Kallah-Iraq] Firestore Daily Quota Reached (429):', errorObj?.message);
    } else {
      console.error('❌ [Kallah-Iraq] Backend API Health Check Failed:', {
        name: errorObj?.name,
        message: errorObj?.message,
        fullError: err,
      });
    }
    console.groupEnd();
  }
}
