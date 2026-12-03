import { Component, type ErrorInfo, type ReactNode } from 'react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected render error');
    return {
      hasError: true,
      message,
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[SecretArea] Renderer error caught by AppErrorBoundary:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh w-full flex items-center justify-center bg-[#090B18] text-[#F5F3FF] p-6">
          <div className="w-full max-w-md rounded-xl border border-[#7000FF]/50 bg-[#171B2B] p-6 shadow-2xl space-y-4">
            <h1 className="text-lg font-bold tracking-tight text-[#F5F3FF]">
              SecretArea could not render this view
            </h1>
            <p className="text-sm text-[#C4B5FD] break-words">
              {this.state.message || 'An unexpected interface error occurred.'}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center rounded-lg bg-[#7000FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#8224ff] transition-colors cursor-pointer"
            >
              Reload SecretArea
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
