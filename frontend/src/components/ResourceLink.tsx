import { Link, useLocation, type LinkProps } from 'react-router-dom'

// Record the route on the outgoing link, not the destination's mount.
// New tabs and pasted URLs have no state and use the detail page's fallback.
export default function ResourceLink({ state, ...props }: LinkProps) {
  const { pathname, search, hash } = useLocation()
  return (
    <Link
      {...props}
      state={state ?? { from: pathname + search + hash, resourcePush: !props.replace }}
    />
  )
}
