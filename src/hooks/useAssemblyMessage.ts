import { useEffect, useState } from 'react'

export function useAssemblyMessage(waiting: boolean) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setVisible(false)
      return
    }
    const timer = setTimeout(() => setVisible(true), 250)
    return () => clearTimeout(timer)
  }, [waiting])
  return waiting && visible
}
