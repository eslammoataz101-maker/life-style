import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = 'حدث خطأ غير متوقع في التطبيق.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed.error?.includes('Missing or insufficient permissions')) {
        message = 'ليست لديك الصلاحية الكافية لتنفيذ هذا الإجراء (تم رفض الطلب بواسطة قواعد الأمان).';
      } else if (parsed.error) {
        message = parsed.error;
      }
    } catch {
      if (error.message) {
        message = error.message;
      }
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('LIFE STYLE GYM ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-xl border border-[#A52A2A]/50 bg-[#0b0b0d] p-6 space-y-5">
            <div className="flex items-center gap-3 text-[#e05252]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-bold text-white">تعذر إكمال العملية</h1>
            </div>
            <p className="text-sm leading-relaxed text-zinc-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#C9A84C] text-black font-bold text-sm px-4 py-2.5 hover:bg-[#d8ba63] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة تحميل التطبيق</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
