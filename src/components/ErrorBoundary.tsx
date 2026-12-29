import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Ocurrió un error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] p-6">
          <div className="max-w-lg w-full bg-white border border-[#E2E6EC] rounded-lg p-6">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              No se pudo mostrar esta vista
            </h2>
            <p className="mt-2 text-sm text-[#64748B] break-words">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 h-9 px-4 rounded-md bg-[#144587] text-white text-sm font-medium hover:bg-[#0F356A] cursor-pointer"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
