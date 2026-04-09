import sys
import json
import urllib.request
import urllib.parse
import re
import random
import time
try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None

# Standard library based scraper to ensure compatibility
USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36"
]

def scrape(query, stores, proxy_url=None, scraper_api_key=None):
    results = []
    
    for store in stores:
        target_url = store['url'].replace("{query}", urllib.parse.quote(query))
        try:
            api_key = scraper_api_key or "71bbb4e424901d7dc5a2ff94e991bd80"
            
            if api_key:
                # ScraperAPI with UAE Premium Proxy
                final_url = f"http://api.scraperapi.com?api_key={api_key}&url={urllib.parse.quote(target_url)}&render=true&country_code=ae&premium=true"
                req = urllib.request.Request(final_url)
            else:
                req = urllib.request.Request(target_url)
                req.add_header('User-Agent', random.choice(USER_AGENTS))

            with urllib.request.urlopen(req, timeout=60) as response:
                html = response.read().decode('utf-8', errors='ignore')
                
                if not BeautifulSoup:
                    results.append({
                        "storeName": store['name'],
                        "products": [],
                        "error": "Python library 'beautifulsoup4' is missing. Please install it for full extraction."
                    })
                    continue

                soup = BeautifulSoup(html, 'html.parser')
                products = []

                # Replicate the selector logic from server.ts
                selectors = [
                    (store.get('selector'), store.get('nameSelector'), store.get('priceSelector'), store.get('imageSelector')),
                    (".product-item", ".product-item-name", ".price", "img"),
                    (".product", ".title", ".price", "img"),
                    (".item", ".name", ".price", "img"),
                    ("div[class*='product']", "h2,h3", "span[class*='price']", "img")
                ]

                for s, ns, ps, isel in selectors:
                    if not s: continue
                    items = soup.select(s)
                    if items:
                        for item in items[:12]:
                            name_el = item.select_one(ns) if ns else None
                            price_el = item.select_one(ps) if ps else None
                            img_el = item.select_one(isel) if isel else item.select_one("img")
                            
                            name = name_el.get_text(strip=True) if name_el else ""
                            price_text = price_el.get_text(strip=True) if price_el else ""
                            
                            # Price parsing
                            price_match = re.search(r'[\d,.]+', price_text)
                            price = 0.0
                            if price_match:
                                price = float(price_match.group(0).replace(',', ''))
                            
                            if name and price > 0:
                                image = ""
                                if img_el:
                                    image = img_el.get('src') or img_el.get('data-src') or img_el.get('data-lazy-src')
                                    if image and not image.startswith('http'):
                                        image = urllib.parse.urljoin(target_url, image)
                                
                                # Product link
                                link_el = item.select_one("a")
                                product_url = target_url
                                if link_el and link_el.get('href'):
                                    product_url = urllib.parse.urljoin(target_url, link_el.get('href'))

                                products.append({
                                    "name": name,
                                    "price": price,
                                    "currency": "AED",
                                    "image": image or f"https://picsum.photos/seed/{urllib.parse.quote(name)}/200/200",
                                    "storeName": store['name'],
                                    "url": product_url
                                })
                        if products:
                            break

                results.append({
                    "storeName": store['name'],
                    "products": products,
                    "error": None if products else "No products found. Please check selectors."
                })
        except Exception as e:
            results.append({
                "storeName": store['name'],
                "products": [],
                "error": str(e)
            })
            
    return results

if __name__ == "__main__":
    try:
        input_data = json.loads(sys.stdin.read())
        query = input_data.get('query')
        stores = input_data.get('stores', [])
        proxy = input_data.get('proxy')
        api_key = input_data.get('scraperApiKey')
        
        output = scrape(query, stores, proxy, api_key)
        print(json.dumps(output))
    except Exception as e:
        print(json.dumps([{"error": str(e)}]))
