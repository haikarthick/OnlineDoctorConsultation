import { useEffect, useState } from 'react'
import { takeHandoff } from '../utils/accessSession'

/** The new tab an admin opens for "view as" / "act as": takes the token handed over, then opens the person's home screen. English: only an admin ever sees it. */
export default function AccessEnter() {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (takeHandoff()) window.location.replace('/dashboard')
    else setFailed(true)
  }, [])
  return (
    <div className="module-page" role="status">
      {failed
        ? <p>This window could not open the account. Close it and start again from the Users screen.</p>
        : <p>Opening the account...</p>}
    </div>
  )
}
