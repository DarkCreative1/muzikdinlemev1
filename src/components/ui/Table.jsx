/** shadcn/ui Table with Wavebox's theme and overflow wrapper. */
export function Table({ className, ...props }) {
  return (
    <div data-slot="table-container" className="track-table-wrap">
      <table data-slot="table" className={className} {...props} />
    </div>
  )
}
export function TableHeader(props) { return <thead data-slot="table-header" {...props} /> }
export function TableBody(props) { return <tbody data-slot="table-body" {...props} /> }
export function TableRow(props) { return <tr data-slot="table-row" {...props} /> }
export function TableHead(props) { return <th data-slot="table-head" scope="col" {...props} /> }
export function TableCell(props) { return <td data-slot="table-cell" {...props} /> }
