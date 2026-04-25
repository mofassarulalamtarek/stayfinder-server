import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.js";

const storage = new CloudinaryStorage({
    cloudinary,
    params: {
        folder: "properties",
        allowed_formats: ["jpg", "jpeg", "png", "webp"]
    }
});

const upload = multer({ storage });

export default upload;

const pdfStorage = new CloudinaryStorage({
    cloudinary,
    params: {
        folder: "user-documents",
        resource_type: "raw", // required for PDFs
        allowed_formats: ["pdf"],
    },
});

export const uploadPdf = multer({ storage: pdfStorage });
