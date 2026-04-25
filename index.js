import express from 'express';
import cors from 'cors';
const port = process.env.PORT || 3000;
import 'dotenv/config';
import { MongoClient, ServerApiVersion, ObjectId } from 'mongodb';
import cookieParser from 'cookie-parser';
import admin from 'firebase-admin';
import upload from './middleware/uploadfirst.js';
import bcrypt from "bcryptjs";
import { createServer } from "http";
import { Server } from "socket.io";
import jwt from 'jsonwebtoken';
import { setupSocketIO } from "./_socketio_.js";
import { verify } from 'crypto';
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(cors({
    origin: ["http://localhost:5173", "http://localhost:5174"],
    credentials: true
}));

const httpServer = createServer(app);
const io = new Server(httpServer, {
    cors: {
        origin: "http://localhost:5173", // Your React frontend
        origin: "http://localhost:5174", // Your React frontend
        credentials: true
    },
});

io.on("connection", (socket) => {
    // console.log("User connected");

    socket.on("joinRoom", (email) => {
        socket.join(email); // join a room by user email
    });

    // Example: whenever a notification is created
    // io.to(userEmail).emit("newNotification", notification);
});

httpServer.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
    // console.log(`Socket.IO server ready`);
});

setupSocketIO(io);

const verfyToken = (req, res, next) => {
    const token = req?.cookies?.token;

    if (!token) {
        return res.status(401).send({ message: "Unauthorized Access" });
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
        if (err) {
            return res.status(401).send({ message: "Unauthorized Access" });
        }
        req.user = decoded;
        next();
    })
}


app.get('/', (req, res) => {
    res.send(`Port is runnign on port ${port}`);
});

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (serviceAccount) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
}

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});



const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.acg4kiv.mongodb.net/?appName=Cluster0`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});


async function run() {
    try {
        await client.connect();
        await client.db("admin").command({ ping: 1 });

        const propertyCollection = client.db('stayFinderDB').collection('properties');
        const usersCollection = client.db('stayFinderDB').collection('users');
        const visitsCollection = client.db('stayFinderDB').collection('visitapplicationts');
        const notificationsCollection = client.db('stayFinderDB').collection('notifications');

        // secret 
        app.post('/jwt', async (req, res) => {
            const { idToken } = req.body;

            try {
                // Verify Firebase token
                const decodedUser = await admin.auth().verifyIdToken(idToken);
                const email = decodedUser.email;

                // Find user from MongoDB
                const user = await usersCollection.findOne({ email });
                if (!user) {
                    return res.status(404).send({ message: "User not found" });
                }

                // Create backend JWT
                const token = jwt.sign(
                    { email: user.email, role: user.role },
                    process.env.ACCESS_TOKEN,
                    { expiresIn: '1d' }
                );

                // Send JWT as cookie
                res.cookie('token', token, {
                    httpOnly: true,
                    secure: false,      // true only in production (https)
                    sameSite: 'lax'
                }).send({ success: true });

            } catch (error) {
                res.status(401).send({ message: "Unauthorized" });
            }
        });


        // visit related api 
        app.post('/visit-applications', async (req, res) => {
            const visitapplication = req.body;
            const result = await visitsCollection.insertOne(visitapplication);

            // aggregate
            const visitId = visitapplication.visitId;
            const properties = await propertyCollection.findOne({ _id: new ObjectId(visitId) });
            let count = 0;
            if (properties.applicantsCount) {
                count = properties.applicantsCount + 1;
            } else { count = 1; }

            // update applicants count in property collection 
            const filter = { _id: new ObjectId(visitId) }
            const updateDoc = {
                $set: {
                    applicantsCount: count
                }
            }
            const updateResult = await propertyCollection.updateOne(filter, updateDoc);

            // Find agent email from property
            // Emit Notifications to Agents
            const property = await propertyCollection.findOne({ _id: new ObjectId(visitapplication.visitId) });

            if (property?.agentEmail) {
                io.to(property.agentEmail).emit("new_visit_request", {
                    message: `New visit request from ${visitapplication.applicantEmail}`,
                    visitId: result.insertedId.toString(),
                });
            }
            res.send(result);
        })

        app.get('/visit-applications', async (req, res) => {
            try {
                const email = req.query.email;
                if (!email) {
                    return res.status(400).send({ message: "Email query is required" });
                }

                const query = { applicantEmail: email };

                const result = await visitsCollection.find(query).toArray();

                // attach property details
                for (const application of result) {
                    const property = await propertyCollection.findOne({ _id: new ObjectId(application.visitId) });
                    if (property) {
                        application.propertyTitle = property.title;
                        application.address = property.address;
                        application.price = property.price;
                        application.status = application.status || "pending"; // <-- important!
                    }
                }

                res.send(result);
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server Error" });
            }
        });

        app.patch('/visit-application/:id', async (req, res) => {
            const id = req.params.id;
            const status = req.body.status; // "approved" or "rejected"
            const filter = { _id: new ObjectId(id) };
            const updateDoc = { $set: { status } };

            const result = await visitsCollection.updateOne(filter, updateDoc);
            res.send(result);
        });

        // app.delete('/visit-application/:id', async (req, res) => {
        //     const id = req.params.id;
        //     const qurey = { _id: new ObjectId(id) };
        //     const result = await visitsCollection.deleteOne(qurey);
        //     res.send(result);
        // })

        // Delete a visit request
        app.delete('/visit-application/:id', async (req, res) => {
            try {
                const id = req.params.id;
                const query = { _id: new ObjectId(id) };

                const result = await visitsCollection.deleteOne(query);
                res.send(result);
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server error", error });
            }
        });

        // for agent (request visits applicant details)
        app.get("/visit-requests", async (req, res) => {
            try {
                const { agentEmail } = req.query;

                let propertiesQuery = {};
                if (agentEmail) {
                    propertiesQuery.agentEmail = agentEmail;
                }

                // 1️⃣ Fetch properties (all for admin, agent-only if agentEmail exists)
                const properties = await propertyCollection
                    .find(propertiesQuery)
                    .toArray();

                if (!properties.length) {
                    return res.send([]);
                }

                const propertyMap = {};
                const propertyIds = properties.map((p) => {
                    const id = p._id.toString();
                    propertyMap[id] = p;
                    return id;
                });

                // 2️⃣ Fetch visit requests for those properties
                const visitRequests = await visitsCollection
                    .find({ visitId: { $in: propertyIds } })
                    .toArray();

                // 3️⃣ Attach property info
                const enrichedRequests = visitRequests.map((visit) => {
                    const property = propertyMap[visit.visitId];

                    return {
                        ...visit,
                        // propertyId: property?._id,
                        propertyTitle: property?.title,
                        address: property?.address,
                        city: property?.city,
                        price: property?.price,
                        status: property?.status,
                        agentEmail: property?.agentEmail,
                    };
                });

                res.send(enrichedRequests);
            } catch (error) {
                console.error("Visit requests error:", error);
                res.status(500).send({
                    message: "Server error",
                    error,
                });
            }
        });

        app.get("/visit-requests/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const query = { _id: new ObjectId(id) };
                const result = await visitsCollection.findOne(query);
                res.send(result);
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server error", error });
            }
        });

        // fully working just without notificaton 
        // app.patch('/visit-requests/:id', async (req, res) => {
        //     try {
        //         const id = req.params.id;
        //         const { status, scheduleDate, message } = req.body;

        //         if (!status && !scheduleDate && !message) {
        //             return res.status(400).send({ message: "Nothing to update" });
        //         }

        //         const filter = { _id: new ObjectId(id) };
        //         const updateDoc = { $set: {} };

        //         if (status) updateDoc.$set.status = status;
        //         if (scheduleDate) updateDoc.$set.scheduleDate = scheduleDate;
        //         if (message) updateDoc.$set.message = message;

        //         const result = await visitsCollection.updateOne(filter, updateDoc);

        //         if (result.matchedCount === 0) {
        //             return res.status(404).send({ message: "Visit request not found" });
        //         }

        //         res.send({ success: true, message: "Visit request updated", result });
        //     } catch (error) {
        //         console.error(error);
        //         res.status(500).send({ message: "Server error", error });
        //     }
        // });

        // this one is to notification 
        app.patch('/visit-requests/:id', async (req, res) => {
            try {
                const id = req.params.id;
                const { status, scheduleDate, message } = req.body;

                if (!status && !scheduleDate && !message) {
                    return res.status(400).send({ message: "Nothing to update" });
                }

                const filter = { _id: new ObjectId(id) };
                const existingVisit = await visitsCollection.findOne(filter);

                if (!existingVisit) {
                    return res.status(404).send({ message: "Visit request not found" });
                }

                // Build update object
                const updateDoc = { $set: {} };
                if (status) updateDoc.$set.status = status;
                if (scheduleDate) updateDoc.$set.scheduleDate = scheduleDate;
                if (message) updateDoc.$set.message = message;

                const result = await visitsCollection.updateOne(filter, updateDoc);

                // ======= NOTIFICATION LOGIC =======
                const notificationsToCreate = [];

                // Status changed?
                if (status && status !== existingVisit.status) {
                    const title = status === "approved" ? "Visit Approved" :
                        status === "rejected" ? "Visit Rejected" :
                            "Visit Status Updated";

                    const notifMessage = status === "rejected" && message
                        ? `Your visit request was rejected. Reason: ${message}`
                        : status === "approved" ?
                            `Your visit request has been approved. Scheduled for ${scheduleDate || "TBD"}.`
                            : `Your visit status has been updated.`;

                    notificationsToCreate.push({
                        userEmail: existingVisit.applicantEmail,
                        visitId: existingVisit._id.toString(),
                        type: "visit_request",
                        title,
                        message: notifMessage,
                        isRead: false,
                        createdAt: new Date()
                    });
                }

                // Schedule date changed?
                if (scheduleDate && scheduleDate !== existingVisit.scheduleDate) {
                    notificationsToCreate.push({
                        userEmail: existingVisit.applicantEmail,
                        visitId: existingVisit._id.toString(),
                        type: "visit_request",
                        title: "Visit Rescheduled",
                        message: `Your visit request schedule has been updated to ${scheduleDate}.`,
                        isRead: false,
                        createdAt: new Date()
                    });
                }

                // Message added without status change
                if (message && (!status || status === existingVisit.status)) {
                    notificationsToCreate.push({
                        userEmail: existingVisit.applicantEmail,
                        visitId: existingVisit._id.toString(),
                        type: "visit_request",
                        title: "Visit Request Updated",
                        message: message,
                        isRead: false,
                        createdAt: new Date()
                    });
                }

                // Insert notifications
                // if (notificationsToCreate.length > 0) {
                //     await notificationsCollection.insertMany(notificationsToCreate);
                // }

                if (notificationsToCreate.length > 0) {
                    await notificationsCollection.insertMany(notificationsToCreate);
                    // console.log("Notifications saved:", notificationsToCreate);

                    notificationsToCreate.forEach(notif => {
                        io.to(notif.userEmail).emit("new_notification", notif);
                        // console.log(`Notification sent to ${notif.userEmail}`);
                    });
                }
                // ======= END NOTIFICATION LOGIC =======
                res.send({ success: true, message: "Visit request updated", result });
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server error", error });
            }
        });

        // notification api
        // get all notifications  
        app.get('/notifications', async (req, res) => {
            try {
                const userEmail = req.query.email;
                if (!userEmail) {
                    return res.status(400).send({ message: "Email query is required" });
                }

                // Fetch notifications for this user, newest first
                const notifications = await notificationsCollection
                    .find({ userEmail })
                    .sort({ createdAt: -1 })
                    .toArray();

                res.send(notifications);
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server error", error });
            }
        });

        // notification mark as read api
        app.patch('/notifications/:id', async (req, res) => {
            try {
                const id = req.params.id;

                // Update isRead to true
                const filter = { _id: new ObjectId(id) };
                const updateDoc = { $set: { isRead: true } };

                const result = await notificationsCollection.updateOne(filter, updateDoc);

                if (result.matchedCount === 0) {
                    return res.status(404).send({ message: "Notification not found" });
                }

                res.send({ success: true, message: "Notification marked as read" });
            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server error", error });
            }
        });


        app.post("/properties", upload.array("images", 10), async (req, res) => {
            try {
                // console.log("FILES RECEIVED:", req.files);
                // console.log("BODY RECEIVED:", req.body);

                // Extract Cloudinary URLs
                const imageUrls = req.files.map(f => f.path);
                // console.log("Image URLs:", imageUrls);

                // Parse amenities safely
                let amenities = [];
                try {
                    amenities = JSON.parse(req.body.amenities);
                } catch (e) {
                    // console.log("Amenities JSON parse error:", e.message);
                }

                const property = {
                    ...req.body,
                    images: imageUrls,
                    amenities,
                    price: Number(req.body.price),
                    bedrooms: Number(req.body.bedrooms),
                    bathrooms: Number(req.body.bathrooms),
                    balcony: Number(req.body.balcony)
                };

                const result = await propertyCollection.insertOne(property);

                return res.status(201).json({
                    message: "Property created successfully",
                    property: result
                });

            } catch (err) {
                console.error("BACKEND ERROR:", err);
                return res.status(500).json({ message: "Upload failed", error: err.message });
            }
        });

        app.get('/properties', async (req, res) => {
            try {
                const {
                    search,
                    city,
                    minPrice,
                    maxPrice,
                    agentEmail,
                    status
                } = req.query;

                let query = {};

                // 📧 Agent filter
                if (agentEmail) {
                    query.agentEmail = agentEmail;
                }

                // 📌 Status filter (ADMIN)
                if (status) {
                    query.status = status;
                }

                // 🔍 Text search
                if (search) {
                    query.$or = [
                        { title: { $regex: search, $options: "i" } },
                        { description: { $regex: search, $options: "i" } },
                        { city: { $regex: search, $options: "i" } }
                    ];
                }

                // 🏙 City filter
                if (city) {
                    query.city = city;
                }

                // 💰 Price filter
                if (minPrice || maxPrice) {
                    query.price = {};
                    if (minPrice) query.price.$gte = Number(minPrice);
                    if (maxPrice) query.price.$lte = Number(maxPrice);
                }

                const result = await propertyCollection.find(query).sort({ _id: -1 }).toArray();
                res.send(result);

            } catch (error) {
                console.error(error);
                res.status(500).send({ message: "Server Error" });
            }
        });

        app.get('/properties/lmt', async (req, res) => {
            const result = await propertyCollection.find().sort({ _id: -1 }).limit(9).toArray()
            res.send(result);
        });

        // aggregate to get property by id
        app.get('/properties/:id', async (req, res) => {
            const id = req.params.id;

            const property = await propertyCollection.findOne({
                _id: new ObjectId(id)
            });

            if (!property) {
                return res.status(404).send({ message: "Property not found" });
            }

            // 🔹 Manual aggregation (same pattern as job-application)
            if (property.agentId) {
                const agent = await usersCollection.findOne(
                    { _id: new ObjectId(property.agentId) },
                    { projection: { email: 1 } }
                );

                if (agent) {
                    property.agentEmail = agent.email; // 👈 add only
                }
            }

            res.send(property);
        });

        // update property details
        app.put(
            "/properties/:id",
            upload.array("images", 10), // accept multiple images
            async (req, res) => {
                const id = req.params.id;

                try {
                    const filter = { _id: new ObjectId(id) };
                    const existingProperty = await propertyCollection.findOne(filter);

                    if (!existingProperty) {
                        return res.status(404).json({ message: "Property not found" });
                    }

                    // Use uploaded images if any, else keep old ones
                    const imageUrls = req.files?.length
                        ? req.files.map(f => f.path)
                        : existingProperty.images;

                    // Parse amenities safely
                    let amenities = [];
                    try {
                        amenities = req.body.amenities ? JSON.parse(req.body.amenities) : existingProperty.amenities;
                    } catch (e) {
                        // console.log("Amenities JSON parse error:", e.message);
                        amenities = existingProperty.amenities;
                    }

                    const updateData = {
                        $set: {
                            title: req.body.title || existingProperty.title,
                            type: req.body.type || existingProperty.type,
                            price: req.body.price ? Number(req.body.price) : existingProperty.price,
                            status: req.body.status || existingProperty.status,
                            bedrooms: req.body.bedrooms ? Number(req.body.bedrooms) : existingProperty.bedrooms,
                            bathrooms: req.body.bathrooms ? Number(req.body.bathrooms) : existingProperty.bathrooms,
                            balcony: req.body.balcony ? Number(req.body.balcony) : existingProperty.balcony,
                            city: req.body.city || existingProperty.city,
                            address: req.body.address || existingProperty.address,
                            furnishing: req.body.furnishing || existingProperty.furnishing,
                            amenities,
                            description: req.body.description || existingProperty.description,
                            images: imageUrls,
                        },
                    };

                    const result = await propertyCollection.updateOne(filter, updateData);

                    res.status(200).json({
                        success: true,
                        message: "Property updated successfully",
                        result,
                    });
                } catch (err) {
                    console.error("UPDATE PROPERTY ERROR:", err);
                    res.status(500).json({ success: false, message: err.message });
                }
            }
        );

        app.get('/properties-by-ids', async (req, res) => {
            const ids = req.query.ids?.split(',') || [];
            const objectIds = ids.map(id => new ObjectId(id));
            const result = await propertyCollection.find({ _id: { $in: objectIds } }).toArray();
            res.send(result);
        });

        // users api

        app.post("/users", upload.single("photo"), async (req, res) => {
            try {
                const { name, role, email, password, createdAT, fireId } = req.body;
                const photo = req.file?.path;

                if (!photo) return res.status(400).json({ message: "Photo is required" });
                if (!role || !email || !name || !password) return res.status(400).json({ message: "Missing required fields" });

                const hashedPassword = await bcrypt.hash(password, 10);

                // Set status based on role
                let status = "active"; // default for regular users
                if (role === "admin") status = "verified";
                if (role === "agent") status = "pending"; // agents need admin approval

                const newUser = {
                    name,
                    role,
                    email,
                    password: hashedPassword,
                    createdAT,
                    fireId,
                    photo,
                    status
                };

                const result = await usersCollection.insertOne(newUser);

                res.status(201).json({
                    message: "User created successfully",
                    userId: result.insertedId,
                    photo,
                    status
                });
            } catch (err) {
                console.error("REGISTER ERROR:", err);
                res.status(500).json({ message: "Registration failed", error: err.message });
            }
        });

        app.get("/users", async (req, res) => {
            const { search, email } = req.query;
            let query = {};

            // Exact email search (highest priority)
            if (email) {
                query = { email };
            }

            // Fuzzy search (name, email, role)
            else if (search) {
                query = {
                    $or: [
                        { name: { $regex: search, $options: "i" } },
                        { email: { $regex: search, $options: "i" } },
                        { role: { $regex: search, $options: "i" } },
                    ],
                };
            }

            const result = await usersCollection.find(query).toArray();
            res.send(result);
        });

        app.get("/users/:id", async (req, res) => {
            const id = req.params.id;

            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ error: "Invalid ID" });
            }

            const user = await usersCollection.findOne({ _id: new ObjectId(id) });
            res.send(user);
        });

        // update specific user
        app.put(
            "/users/:id",
            upload.fields([
                { name: "photo", maxCount: 1 },
                { name: "nidImage", maxCount: 1 },
            ]),
            async (req, res) => {
                try {
                    const { id } = req.params;
                    if (!ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid user ID" });

                    const updateDoc = { $set: {} };

                    if (req.body.name) updateDoc.$set.name = req.body.name;
                    if (req.body.nidNumber) updateDoc.$set.nidNumber = req.body.nidNumber;

                    if (req.files?.photo) updateDoc.$set.photo = req.files.photo[0].path;
                    if (req.files?.nidImage) updateDoc.$set.nidImage = req.files.nidImage[0].path;

                    if (Object.keys(updateDoc.$set).length === 0) {
                        return res.status(400).json({ message: "Nothing to update" });
                    }

                    const result = await usersCollection.updateOne({ _id: new ObjectId(id) }, updateDoc);

                    if (!result.matchedCount) return res.status(404).json({ message: "User not found" });

                    res.json({ success: true, message: "Profile updated successfully" });
                } catch (err) {
                    console.error(err);
                    res.status(500).json({ success: false, message: err.message });
                }
            }
        );

        // updating status of agents for verify
        app.patch("/users/:id/status", async (req, res) => {
            try {
                const { id } = req.params;
                const { newStatus, requesterRole } = req.body;

                if (!ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid user ID" });

                const user = await usersCollection.findOne({ _id: new ObjectId(id) });
                if (!user) return res.status(404).json({ message: "User not found" });

                if (requesterRole !== "admin") return res.status(403).json({ message: "Only admins can update status" });

                await usersCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { status: newStatus } }
                );

                res.status(200).json({ message: "Status updated successfully" }); // always success
            } catch (err) {
                console.error(err);
                res.status(500).json({ message: "Server error", error: err.message });
            }
        });

        // delete specific user
        app.delete("/users/:id", async (req, res) => {
            try {
                const { id } = req.params;
                const { requesterRole } = req.body || {};

                // console.log("=== DELETE REQUEST ===");
                // console.log("User ID to delete:", id);
                // console.log("Requester Role:", requesterRole);

                // Admin only check
                if (requesterRole !== "admin") {
                    return res.status(403).json({
                        success: false,
                        message: "Admin only action"
                    });
                }

                // Validate ObjectId
                if (!ObjectId.isValid(id)) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid user ID format"
                    });
                }

                // Find user in MongoDB first
                const user = await usersCollection.findOne({ _id: new ObjectId(id) });
                if (!user) {
                    return res.status(404).json({
                        success: false,
                        message: "User not found in database"
                    });
                }

                // console.log("Found user:", {
                //     id: user._id,
                //     email: user.email,
                //     fireid: user.fireId
                // });

                // Delete from Firebase if fireid exists
                let firebaseResult = null;
                if (user.fireId) {
                    try {
                        // console.log("Attempting to delete from Firebase with fireid:", user.fireId);
                        await admin.auth().deleteUser(user.fireId);
                        firebaseResult = { success: true, message: "Firebase user deleted" };
                        // console.log("Firebase deletion successful");
                    } catch (firebaseError) {
                        console.error("Firebase deletion error:", firebaseError);

                        // Check if it's a "user not found" error in Firebase
                        if (firebaseError.code === 'auth/user-not-found') {
                            // console.log("User not found in Firebase, continuing with MongoDB deletion");
                            firebaseResult = {
                                success: false,
                                message: "User not found in Firebase"
                            };
                        } else {
                            // For other Firebase errors, you might want to decide whether to continue
                            console.warn("Firebase deletion failed, but continuing with MongoDB deletion");
                            firebaseResult = {
                                success: false,
                                message: firebaseError.message
                            };
                        }
                    }
                } else {
                    // console.log("No fireid found, skipping Firebase deletion");
                    firebaseResult = { success: false, message: "No fireid found" };
                }

                // Delete from MongoDB
                const mongoResult = await usersCollection.deleteOne({
                    _id: new ObjectId(id),
                });

                if (mongoResult.deletedCount === 0) {
                    return res.status(500).json({
                        success: false,
                        message: "Failed to delete user from database"
                    });
                }

                // console.log("=== DELETE SUCCESS ===");
                return res.status(200).json({
                    success: true,
                    message: "User deleted successfully",
                    deletedUser: {
                        id: user._id,
                        email: user.email,
                        name: user.name
                    },
                    firebase: firebaseResult,
                    mongoDB: {
                        deletedCount: mongoResult.deletedCount
                    }
                });

            } catch (error) {
                console.error("DELETE ERROR:", error);
                return res.status(500).json({
                    success: false,
                    message: "Server error",
                    error: error.message
                });
            }
        });

        // add like 
        app.patch('/users/like/:email', async (req, res) => {
            const email = req.params.email;
            const { propertyId } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $addToSet: { likedProperties: propertyId } }
            );

            res.send(result);
        });

        // remove like 
        app.patch('/users/unlike/:email', async (req, res) => {
            const email = req.params.email;
            const { propertyId } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $pull: { likedProperties: propertyId } }
            );

            res.send(result);
        });

        // add requested visit 
        app.patch('/users/request-visit/:email', verfyToken, async (req, res) => {
            const email = req.params.email;
            const { propertyId } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $addToSet: { requestedVisits: propertyId } }
            );

            res.send(result);
        });

        // remove requested visit 
        app.patch('/users/unrequest-visit/:email', async (req, res) => {
            const email = req.params.email;
            const { propertyId } = req.body;

            const result = await usersCollection.updateOne(
                { email },
                { $pull: { requestedVisits: propertyId } }
            );

            res.send(result);
        });

        app.delete('/user-liked-property/:id', async (req, res) => {
            const propertyId = req.params.id;
            const email = req.query.email;
            // Remove propertyId from user's isLiked array in DB
            const result = await usersCollection.updateOne(
                { email },
                { $pull: { likedProperties: propertyId } } // assuming you store likedProperties
            );
            res.send(result);
        });

        app.use((err, req, res, next) => {
            if (err instanceof multer.MulterError) {
                console.error("MULTER ERROR:", err.message);
                return res.status(400).json({ message: err.message });
            }

            if (err) {
                console.error("GENERAL ERROR:", err.message);
                return res.status(400).json({ message: err.message });
            }

            next();
        });

        // console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
    }
}


run().catch(console.dir);


app.listen(port, () => {
    console.log(`port is running at http://localhost:${port}`);
})