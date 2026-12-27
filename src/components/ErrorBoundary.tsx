import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TradeDesk AI UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error) friendly = parsed.error;
      } catch {
        // Keep raw message
      }
      return (
        <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#111827] border border-[#222E42] rounded-lg p-6">
            <h1 className="text-lg font-semibold text-[#F1F5F9]">Something went wrong</h1>
            <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="mt-5 px-4 py-2 text-sm font-medium text-white bg-[#3B82F6] hover:bg-[#2563EB] rounded-md transition-colors"
            >
              Return to workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
