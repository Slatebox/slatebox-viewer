// /canvas/<shareId> (a universal link, once the server's app links name this app): open it here.
import { Redirect, useLocalSearchParams } from 'expo-router'

export default function CanvasLink() {
  const { shareId } = useLocalSearchParams<{ shareId: string }>()
  return <Redirect href={{ pathname: '/open', params: { slate: shareId } }} />
}
