// export function setupSocketIO(io) {
//     io.on("connection", (socket) => {
//         console.log("User connected:", socket.id);

//         socket.on("join", (email) => {
//             socket.join(email); // join room for this user
//             console.log(`User ${email} joined room`);
//         });

//         socket.on("disconnect", () => {
//             console.log("User disconnected:", socket.id);
//         });
//     });
// }

// _socketio_.js - Improved version
export function setupSocketIO(io) {
    const userSockets = new Map(); // Map email to socket.id

    io.on("connection", (socket) => {
        console.log("User connected:", socket.id);

        // Handle user joining their room
        socket.on("join", (email) => {
            if (!email) {
                console.log("No email provided for join");
                return;
            }

            socket.join(email);
            userSockets.set(socket.id, email);
            console.log(`User ${email} joined room (socket: ${socket.id})`);

            // Acknowledge connection
            socket.emit("connected", {
                message: "Connected to notification server",
                email
            });
        });

        // Handle disconnection
        socket.on("disconnect", () => {
            const email = userSockets.get(socket.id);
            if (email) {
                console.log(`User ${email} disconnected (socket: ${socket.id})`);
                userSockets.delete(socket.id);
            } else {
                console.log("Unknown user disconnected:", socket.id);
            }
        });

        // Handle errors
        socket.on("error", (error) => {
            console.error("Socket error:", error);
        });

        // Optional: Ping to keep connection alive
        socket.on("ping", (data) => {
            socket.emit("pong", { timestamp: Date.now(), ...data });
        });
    });

    // Export io for use in routes
    return io;
}