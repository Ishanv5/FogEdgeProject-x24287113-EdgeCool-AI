import os
import json
import logging
from typing import Dict, Any

try:
    import boto3
    from botocore.exceptions import BotoCoreError, ClientError
    BOTO3_AVAILABLE = True
except ImportError:
    BOTO3_AVAILABLE = False

logger = logging.getLogger("edgecool.aws_client")

class AWSClient:
    def __init__(self):
        self.sqs_url = os.getenv("AWS_SQS_QUEUE_URL")
        self.region = os.getenv("AWS_REGION", "us-east-1")
        self.mock_mode = True
        self.sqs_client = None

        if not BOTO3_AVAILABLE:
            logger.warning("boto3 package not installed. Running in Mock Mode.")
            return

        # Check if AWS credentials are set in env or shared credentials file
        aws_access_key = os.getenv("AWS_ACCESS_KEY_ID")
        aws_secret_key = os.getenv("AWS_SECRET_ACCESS_KEY")
        
        # Learner Labs typically have access key, secret key and session token.
        # If any are present, or if AWS_PROFILE is set, try to connect.
        has_credentials = (aws_access_key and aws_secret_key) or os.path.exists(os.path.expanduser("~/.aws/credentials")) or os.getenv("AWS_PROFILE")

        if not has_credentials:
            logger.info("AWS Credentials not detected in environment or credentials file. AWS client running in Mock Mode.")
            return

        if not self.sqs_url:
            logger.warning("AWS SQS Queue URL (AWS_SQS_QUEUE_URL) not set. Running in Mock Mode for SQS publishing.")
            return

        try:
            # Setup session
            session = boto3.Session(
                aws_access_key_id=aws_access_key,
                aws_secret_access_key=aws_secret_key,
                aws_session_token=os.getenv("AWS_SESSION_TOKEN"),
                region_name=self.region
            )
            self.sqs_client = session.client("sqs")
            # Verify connectivity by getting queue attributes (will fail if credentials/permissions are invalid)
            self.sqs_client.get_queue_attributes(
                QueueUrl=self.sqs_url,
                AttributeNames=["QueueArn"]
            )
            self.mock_mode = False
            logger.info(f"Successfully connected to AWS SQS at {self.sqs_url}. Cloud publisher active.")
        except Exception as e:
            logger.error(f"Failed to connect to AWS SQS: {e}. Falling back to Mock Mode.")
            self.sqs_client = None
            self.mock_mode = True

    def publish_to_queue(self, event_data: Dict[str, Any], force_cache: bool = False) -> bool:
        """
        Publishes a processed event to SQS queue. 
        If in mock mode or force_cache is True, writes to cache or mock outputs.
        """
        payload = json.dumps(event_data)
        
        if force_cache:
            # Force write to local offline cache to simulate link breakage
            cache_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cache")
            os.makedirs(cache_dir, exist_ok=True)
            cache_file = os.path.join(cache_dir, "offline_cache.jsonl")
            try:
                with open(cache_file, "a") as f:
                    f.write(payload + "\n")
            except Exception as ce:
                logger.error(f"Failed to write to offline cache: {ce}")
            logger.debug(f"[FORCE CACHE] Telemetry for {event_data.get('rackId')} cached locally.")
            return True

        if self.mock_mode or not self.sqs_client:
            # Mock behavior: Log details to local mock output directory
            mock_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mock_aws_output")
            os.makedirs(mock_dir, exist_ok=True)
            
            # Save SQS messages into a rolling log file
            mock_sqs_file = os.path.join(mock_dir, "sqs_queue.jsonl")
            try:
                with open(mock_sqs_file, "a") as f:
                    f.write(payload + "\n")
            except Exception as e:
                logger.error(f"Failed to write to mock SQS file: {e}")
                
            logger.debug(f"[MOCK SQS PUBLISH] Sent message for rack {event_data.get('rackId')}")
            return True

        try:
            self.sqs_client.send_message(
                QueueUrl=self.sqs_url,
                MessageBody=payload
            )
            logger.debug(f"[AWS SQS PUBLISH] Sent message for rack {event_data.get('rackId')}")
            return True
        except (BotoCoreError, ClientError) as e:
            logger.error(f"Failed to publish to SQS: {e}. Backing up event locally.")
            # Cache locally if cloud fails (Functional requirement)
            cache_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cache")
            os.makedirs(cache_dir, exist_ok=True)
            cache_file = os.path.join(cache_dir, "offline_cache.jsonl")
            try:
                with open(cache_file, "a") as f:
                    f.write(payload + "\n")
            except Exception as ce:
                logger.error(f"Failed to write to offline cache: {ce}")
            return False

            
    def get_offline_cache_count(self) -> int:
        cache_file = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cache", "offline_cache.jsonl")
        if not os.path.exists(cache_file):
            return 0
        try:
            with open(cache_file, "r") as f:
                return sum(1 for _ in f)
        except Exception:
            return 0

    def flush_offline_cache(self) -> int:
        """
        Attempts to resend cached messages to SQS if SQS is back online.
        """
        if self.mock_mode or not self.sqs_client:
            return 0
            
        cache_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cache")
        cache_file = os.path.join(cache_dir, "offline_cache.jsonl")
        if not os.path.exists(cache_file):
            return 0
            
        logger.info("AWS Client: Online. Attempting to flush local offline cache...")
        
        try:
            with open(cache_file, "r") as f:
                lines = f.readlines()
        except Exception as e:
            logger.error(f"Failed to read cache file: {e}")
            return 0
            
        if not lines:
            return 0
            
        success_count = 0
        failed_lines = []
        
        for line in lines:
            try:
                self.sqs_client.send_message(
                    QueueUrl=self.sqs_url,
                    MessageBody=line.strip()
                )
                success_count += 1
            except Exception as e:
                logger.error(f"Failed to publish cached message: {e}")
                failed_lines.append(line)
                
        # Re-write failed ones or delete if clean
        try:
            if failed_lines:
                with open(cache_file, "w") as f:
                    f.writelines(failed_lines)
            else:
                os.remove(cache_file)
        except Exception as e:
            logger.error(f"Failed to clean/update cache file: {e}")
            
        logger.info(f"Successfully flushed {success_count} offline cache events to SQS.")
        return success_count
