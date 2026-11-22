"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

type ToastKind = "loading" | "success" | "error" | "info";

type ToastState = {
  kind: ToastKind;
  message: string;
};

type ToastContextValue = {
  showToast: (kind: ToastKind, message: string) => void;
  hideToast: () => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function useDownloadToast() {
  const context = useContext(ToastContext);
  const pathname = usePathname();

  const mountedRef = useRef(false);
  const currentPathRef = useRef(pathname);

  useEffect(() => {
    mountedRef.current = true;
    currentPathRef.current = pathname;

    return () => {
      mountedRef.current = false;
    };
  }, [pathname]);

  const showToast = useCallback(
    (kind: ToastKind, message: string) => {
      if (
        !mountedRef.current ||
        currentPathRef.current !== pathname
      ) {
        return;
      }

      context?.showToast(kind, message);
    },
    [context, pathname]
  );

  const hideToast = useCallback(() => {
    if (
      !mountedRef.current ||
      currentPathRef.current !== pathname
    ) {
      return;
    }

    context?.hideToast();
  }, [context, pathname]);

  if (!context) {
    throw new Error("DownloadToastProvider が必要です。");
  }

  return { showToast, hideToast };
}

export default function DownloadToastProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const pathname = usePathname();
  const previousPathRef = useRef(pathname);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (previousPathRef.current === pathname) {
      return;
    }

    previousPathRef.current = pathname;
    clearTimer();
    setToast(null);
  }, [pathname, clearTimer]);

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

const showToast = useCallback(
  (kind: ToastKind, message: string) => {
    clearTimer();
    setToast({ kind, message });

    if (kind === "loading") {
      timerRef.current = setTimeout(() => {
        setToast({
          kind: "error",
          message:
            "保存処理が続いています。反応がない場合は保存先を確認してください。",
        });

        timerRef.current = setTimeout(() => {
          setToast(null);
          timerRef.current = null;
        }, 4000);
      }, 15000);

      return;
    }

    const duration = kind === "error" ? 4000 : 2000;

    timerRef.current = setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, duration);
  },
  [clearTimer]
);

  const hideToast = useCallback(() => {
    clearTimer();
    setToast(null);
  }, [clearTimer]);

  return (
    <ToastContext.Provider value={{ showToast, hideToast }}>
      {children}

      {toast && (
        <div
          role={toast.kind === "error" ? "alert" : "status"}
          style={{
            position: "fixed",
            top: "calc(72px + env(safe-area-inset-top, 0px))",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 10000,
            maxWidth: "calc(100vw - 32px)",
            padding: "12px 16px",
            borderRadius: 12,
            background: "rgba(30, 30, 30, 0.94)",
            color: "#fff",
            boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 14,
            fontWeight: 600,
            pointerEvents: "none",
          }}
        >
          <span aria-hidden="true">
            {toast.kind === "loading" ? "◌" :
             toast.kind === "success" ? "✓" :
             toast.kind === "error" ? "!" : "↓"}
          </span>

          <span>{toast.message}</span>
        </div>
      )}
    </ToastContext.Provider>
  );
}