/**
 * UI Store (Zustand)
 *
 * Manages global UI state: modals, toasts, sidebar, theme.
 */

import { create } from 'zustand';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
  duration?: number;
}

interface UIStore {
  // Sidebar
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;

  // Create post modal
  createPostOpen: boolean;
  setCreatePostOpen: (open: boolean) => void;

  // Image viewer
  imageViewerOpen: boolean;
  imageViewerImages: string[];
  imageViewerIndex: number;
  openImageViewer: (images: string[], startIndex?: number) => void;
  closeImageViewer: () => void;

  // Toasts
  toasts: Toast[];
  addToast: (message: string, type?: ToastType, duration?: number) => void;
  removeToast: (id: string) => void;
}

export const useUIStore = create<UIStore>()((set) => ({
  // Sidebar
  sidebarOpen: false,
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),

  // Create post
  createPostOpen: false,
  setCreatePostOpen: (open) => set({ createPostOpen: open }),

  // Image viewer
  imageViewerOpen: false,
  imageViewerImages: [],
  imageViewerIndex: 0,
  openImageViewer: (images, startIndex = 0) =>
    set({ imageViewerOpen: true, imageViewerImages: images, imageViewerIndex: startIndex }),
  closeImageViewer: () =>
    set({ imageViewerOpen: false, imageViewerImages: [], imageViewerIndex: 0 }),

  // Toasts
  toasts: [],
  addToast: (message, type = 'info', duration = 4000) => {
    const id = Math.random().toString(36).slice(2);
    set((s) => ({ toasts: [...s.toasts, { id, message, type, duration }] }));
    // Auto-remove
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, duration);
  },
  removeToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
