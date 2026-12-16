import os
import sys
import json
import argparse
import requests
import numpy as np
from PIL import Image

DATA_DIR = os.path.join(os.path.dirname(__file__), 'public', 'data')
os.makedirs(DATA_DIR, exist_ok=True)

class TerrainSource:
    def get_elevation_grid(self) -> np.ndarray:
        raise NotImplementedError
    
    def get_metadata(self) -> dict:
        raise NotImplementedError

class LOLATerrainSource(TerrainSource):
    URL = "https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/data/lola_gdr/cylindrical/img/ldem_4.img"
    IMG_FILE = os.path.join(DATA_DIR, "ldem_4.img")
    
    def download_file(self):
        if os.path.exists(self.IMG_FILE):
            print("LOLA data file already exists. Skipping download.")
            return

        print(f"Downloading LOLA DEM from {self.URL}...")
        try:
            response = requests.get(self.URL, stream=True, verify=False)
            response.raise_for_status()
            total_size = int(response.headers.get('content-length', 0))
            
            downloaded = 0
            with open(self.IMG_FILE, 'wb') as f:
                for chunk in response.iter_content(chunk_size=8192):
                    if chunk:
                        f.write(chunk)
                        downloaded += len(chunk)
                        if total_size > 0:
                            percent = (downloaded / total_size) * 100
                            print(f"\rProgress: {percent:.1f}% ({downloaded}/{total_size} bytes)", end="")
            print("\nDownload complete.")
        except Exception as e:
            print(f"\nError downloading LOLA data: {e}")
            if os.path.exists(self.IMG_FILE):
                os.remove(self.IMG_FILE)
            sys.exit(1)

    def get_elevation_grid(self) -> np.ndarray:
        self.download_file()
        print("Reading LOLA data...")
        # 720 rows x 1440 columns, little-endian 16-bit signed integers (<i2)
        with open(self.IMG_FILE, 'rb') as f:
            data = f.read()
        
        # Convert to numpy array
        grid = np.frombuffer(data, dtype='<i2').reshape((720, 1440))
        
        # elevation_m = DN x 0.5
        elevation_m = grid * 0.5
        return elevation_m

    def get_metadata(self) -> dict:
        return {
            "width": 1440,
            "height": 720,
            "ref_radius_km": 1737.4,
            "elev_offset_m": 20000,
            "elev_scale": 1,
            "min_elev_m": -9178.0,
            "max_elev_m": 10786.0
        }

class SyntheticTerrainSource(TerrainSource):
    def get_elevation_grid(self) -> np.ndarray:
        print("Generating synthetic terrain data...")
        width, height = 1440, 720
        grid = np.zeros((height, width), dtype=np.float32)
        
        x = np.linspace(0, 2 * np.pi, width)
        y = np.linspace(0, np.pi, height)
        xx, yy = np.meshgrid(x, y)
        
        # Base terrain from overlapping sine waves
        grid += np.sin(3 * xx) * np.cos(3 * yy) * 2000
        grid += np.sin(7 * xx + 1.5) * np.cos(5 * yy) * 1000
        grid += np.sin(13 * xx) * np.cos(17 * yy + 0.5) * 500
        grid += np.sin(23 * xx + 2) * np.cos(29 * yy) * 250
        
        # Add random craters
        np.random.seed(42)
        num_craters = 200
        for _ in range(num_craters):
            cx = np.random.randint(0, width)
            cy = np.random.randint(0, height)
            radius = np.random.randint(5, 50)
            depth = np.random.uniform(500, 3000)
            
            # To handle wrap-around in longitude:
            dx = np.minimum(np.abs(np.arange(width) - cx), width - np.abs(np.arange(width) - cx))
            dy = np.arange(height) - cy
            dxx, dyy = np.meshgrid(dx, dy)
            dist = np.sqrt(dxx**2 + dyy**2)
            
            # Create crater depression with a rim
            crater_mask = dist < (radius * 1.5)
            crater_profile = np.where(dist < radius, 
                                      -depth * (1 - (dist/radius)**2), 
                                      depth * 0.2 * (1 - ((dist-radius)/(radius*0.5))**2))
            
            grid = np.where(crater_mask, grid + crater_profile, grid)
            
        # Scale to match Moon's range approximately
        min_val = np.min(grid)
        max_val = np.max(grid)
        
        target_min, target_max = -9000, 10000
        grid = (grid - min_val) / (max_val - min_val) * (target_max - target_min) + target_min
        return grid

    def get_metadata(self) -> dict:
        return {
            "width": 1440,
            "height": 720,
            "ref_radius_km": 1737.4,
            "elev_offset_m": 20000,
            "elev_scale": 1,
            "min_elev_m": -9000.0,
            "max_elev_m": 10000.0
        }

def save_heightmap(elevation_m: np.ndarray, metadata: dict, prefix: str):
    offset_m = metadata['elev_offset_m']
    offset_value = elevation_m + offset_m
    pixel_value = np.clip(offset_value, 0, 65535).astype(np.uint16)
    
    r = (pixel_value >> 8) & 0xFF
    g = pixel_value & 0xFF
    b = np.zeros_like(r, dtype=np.uint8)
    a = np.full_like(r, 255, dtype=np.uint8)
    
    rgba = np.stack((r.astype(np.uint8), g.astype(np.uint8), b, a), axis=-1)
    
    img = Image.fromarray(rgba, 'RGBA')
    
    png_path = os.path.join(DATA_DIR, f"{prefix}_heightmap.png")
    img.save(png_path)
    print(f"Saved heightmap to {png_path}")
    
    json_path = os.path.join(DATA_DIR, f"{prefix}_meta.json")
    with open(json_path, 'w') as f:
        json.dump(metadata, f, indent=2)
    print(f"Saved metadata to {json_path}")


def main():
    parser = argparse.ArgumentParser(description="Process Moon DEM data.")
    parser.add_argument("mode", choices=["moon", "synthetic", "all"], help="Which dataset to generate")
    args = parser.parse_args()
    
    modes = [args.mode] if args.mode != "all" else ["synthetic", "moon"]
    
    if "synthetic" in modes:
        print("\n--- Processing Synthetic Terrain ---")
        source = SyntheticTerrainSource()
        grid = source.get_elevation_grid()
        meta = source.get_metadata()
        meta["min_elev_m"] = round(float(np.min(grid)), 2)
        meta["max_elev_m"] = round(float(np.max(grid)), 2)
        save_heightmap(grid, meta, "synthetic")
        
    if "moon" in modes:
        print("\n--- Processing Moon Terrain ---")
        source = LOLATerrainSource()
        grid = source.get_elevation_grid()
        meta = source.get_metadata()
        meta["min_elev_m"] = round(float(np.min(grid)), 2)
        meta["max_elev_m"] = round(float(np.max(grid)), 2)
        save_heightmap(grid, meta, "moon")

if __name__ == "__main__":
    main()
