import { Drawer } from '@base-ui/react/drawer'

export default function MobileSidebarDrawer({ open, onClose, className, children }) {
  return (
    <Drawer.Root open={open} swipeDirection="left" onOpenChange={(next) => { if (!next) onClose() }}>
      <Drawer.Portal>
        <Drawer.Backdrop className="sidebar-backdrop" />
        <Drawer.Viewport className="sidebar-drawer-viewport">
          <Drawer.Popup id="mobile-sidebar" className={className} aria-label="Mobil menü">
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
