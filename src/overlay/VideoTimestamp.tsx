import React, { useState, useEffect } from 'react';
import { youtubeDetector } from '../content/detector';
import { formatTimestamp } from '../shared/utils';

interface VideoTimestampProps {
  initialTime?: number;
  duration: number;
}

export const VideoTimestamp: React.FC<VideoTimestampProps> = ({
  initialTime = 0,
  duration,
}) => {
  const [currentTime, setCurrentTime] = useState<number>(initialTime);

  useEffect(() => {
    const unsubscribe = youtubeDetector.subscribeTime((newTime) => {
      setCurrentTime(newTime);
    });
    return unsubscribe;
  }, []);

  return (
    <span className="clipnu-timestamp" title="Current Time / Duration">
      {formatTimestamp(currentTime)}/{formatTimestamp(duration)}
    </span>
  );
};

export default VideoTimestamp;
