// /canvas/<shareId> (an app link or universal link): open it here. The app claims only Slatebox Cloud's
// links (app.config.js), so the slate is on Cloud whichever server the app is using now.
import { Redirect, useLocalSearchParams } from 'expo-router'
import identity from '../../../identity'

export default function CanvasLink() {
  const { shareId } = useLocalSearchParams<{ shareId: string }>()
  return <Redirect href={{ pathname: '/open', params: { server: identity.cloudOrigin, slate: shareId } }} />
}
