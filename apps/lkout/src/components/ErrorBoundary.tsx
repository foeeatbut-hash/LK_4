import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  title?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Непредвиденная ошибка интерфейса.',
    };
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="m-4 p-5 rounded-lg border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] flex flex-col items-start gap-3"
        >
          <div className="flex items-center gap-2 text-[var(--rose-text)] font-semibold text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{this.props.title || 'Не удалось отобразить раздел'}</span>
          </div>
          <p className="text-xs text-[var(--text-2)] leading-relaxed">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)] cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Повторить отображение</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
