try:
    import requests
    print("REQUESTS_AVAILABLE")
except ImportError:
    print("REQUESTS_MISSING")
