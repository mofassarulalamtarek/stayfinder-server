import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.js";

// Configure storage for Cloudinary
const storage = new CloudinaryStorage({
  cloudinary,
  params: (req, file) => {
    // Profile photo
    if (file.fieldname === "photo") {
      return {
        folder: "user-profiles",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      };
    }

    // NID image
    if (file.fieldname === "nidImage") {
      return {
        folder: "user-documents",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      };
    }

    // Default fallback (optional)
    return {
      folder: "misc",
      allowed_formats: ["jpg", "jpeg", "png", "webp"],
    };
  },
});

const upload = multer({ storage });

export default upload;
