
require("dotenv").config();

const onvif = require("node-onvif");

const CAMERA_USER = process.env.CAMERA_USER;
const CAMERA_PASS = process.env.CAMERA_PASS;
const CAMERA_XADDR = process.env.CAMERA_XADDR;

const discoverCameras = async () => {
  console.log("\n==================================");
  console.log("   BHARAT CAMERA DISCOVERY TOOL");
  console.log("==================================\n");

  try {
    let cameras = [];

    // Option 1: Discover ONVIF cameras on local network
    if (CAMERA_XADDR) {
      cameras = [
        {
          name: "Manually configured camera",
          xaddrs: [CAMERA_XADDR],
          scopes: [],
          types: [],
        },
      ];
    } else {
      console.log("Searching for ONVIF cameras...\n");

      cameras = await onvif.startProbe();
    }

    if (!cameras.length) {
      console.log("No ONVIF cameras discovered.");
      return;
    }

    console.log(`Found ${cameras.length} camera(s).\n`);

    for (let i = 0; i < cameras.length; i++) {
      const camera = cameras[i];

      console.log("----------------------------------");
      console.log(`CAMERA ${i + 1}`);
      console.log("----------------------------------");

      console.log("Name:", camera.name || "Unknown");
      console.log("Hardware:", camera.hardware || "Unknown");
      console.log("Location:", camera.location || "Unknown");
      console.log("Types:", camera.types || []);
      console.log("IP / Service URLs:", camera.xaddrs || []);
      console.log("Scopes:", camera.scopes || []);

      // Do not attempt video access without credentials.
      if (!CAMERA_USER || !CAMERA_PASS) {
        console.log(
          "\nDevice discovered. Credentials not configured."
        );
        console.log(
          "Set CAMERA_USER and CAMERA_PASS to retrieve authorized device details."
        );
        continue;
      }

      const xaddr = camera.xaddrs?.[0];

      if (!xaddr) {
        console.log("No ONVIF service URL available.");
        continue;
      }

      try {
        const device = new onvif.OnvifDevice({
          xaddr,
          user: CAMERA_USER,
          pass: CAMERA_PASS,
        });

        console.log("\nConnecting using supplied credentials...");

        const info = await device.init();

        console.log("\nAUTHENTICATED DEVICE INFORMATION");
        console.log(JSON.stringify(info, null, 2));

        console.log("\nCAMERA PROFILES");
        console.log(
          JSON.stringify(device.getProfileList(), null, 2)
        );

        console.log("\nAUTHORIZED UDP STREAM URL");

        console.log(device.getUdpStreamUrl());

      } catch (error) {
        console.log(
          "\nCamera authentication/connection failed:",
          error.message
        );
      }
    }

  } catch (error) {
    console.error("Discovery failed:", error.message);
  }
};

discoverCameras();
