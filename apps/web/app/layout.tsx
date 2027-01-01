import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import './style.css'
export const metadata = {
  title: 'WDHD · Work dashboard',
  description: 'Project activity and progress',
  robots: { index: false, follow: false },
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
