import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] Caught runtime error:', error, info);
  }

  private handleRecover = () => {
    this.setState({ error: null });
  };

  public render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-950 p-6 text-center text-slate-100">
          <div className="max-w-md space-y-4 rounded-xl border border-rose-500/40 bg-slate-900 p-6 shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-950 text-rose-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="text-base font-semibold text-white">
              Scene interrupted
            </h1>
            <p className="text-xs leading-relaxed text-slate-300">
              {this.state.error.message ||
                'An unexpected graphics or memory interruption occurred.'}
            </p>
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Resume App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
