import { Menu } from '@base-ui/react/menu'
import { useUI } from '../../context/UIContext.jsx'

export default function ContextMenu() {
  const { menu, closeMenu } = useUI()
  const anchor = menu?.trigger?.tagName === 'BUTTON' ? menu.trigger : menu && {
    getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0),
  }

  return (
    <Menu.Root open={Boolean(menu)} modal={false} onOpenChange={(open) => { if (!open) closeMenu() }}>
      <Menu.Portal>
        <Menu.Positioner anchor={anchor} align="start" sideOffset={6} collisionPadding={8} className="context-menu-positioner">
          <Menu.Popup className="context-menu">
            {menu?.items.map((item, index) => item.separator ? (
              <Menu.Separator key={index} className="context-menu__separator" />
            ) : (
              <Menu.Item
                key={index}
                className={`context-menu__item${item.danger ? ' context-menu__item--danger' : ''}`}
                onClick={(event) => { event.stopPropagation(); item.onClick?.() }}
              >
                {item.icon && <span aria-hidden="true">{item.icon}</span>}
                {item.label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
