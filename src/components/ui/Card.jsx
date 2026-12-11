/** shadcn/ui Card, adapted to use Wavebox's theme classes. */
export function Card({ as: Element = 'div', className, ...props }) {
  return <Element data-slot="card" className={className} {...props} />
}
