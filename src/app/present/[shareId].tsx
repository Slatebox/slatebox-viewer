// /present/<shareId>: open the slate presenting.
import { Redirect, useLocalSearchParams } from 'expo-router'

export default function PresentLink() {
  const { shareId } = useLocalSearchParams<{ shareId: string }>()
  return <Redirect href={{ pathname: '/open', params: { slate: shareId, present: '1' } }} />
}
