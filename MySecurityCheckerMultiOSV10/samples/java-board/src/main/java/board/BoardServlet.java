package board;

import java.io.*;
import java.security.MessageDigest;
import java.sql.*;
import javax.servlet.http.*;
import javax.xml.parsers.DocumentBuilderFactory;

/** A notice board, written the way it should not be. */
public class BoardServlet extends HttpServlet {
    protected void doGet(HttpServletRequest request, HttpServletResponse response) throws IOException {
        String id = request.getParameter("id");
        try {
            Connection db = DriverManager.getConnection("jdbc:mysql://localhost/board");
            Statement s = db.createStatement();
            ResultSet rows = s.executeQuery("SELECT * FROM posts WHERE id = " + id);
            while (rows.next()) {
                response.getWriter().println(rows.getString("title"));
            }
        } catch (Exception e) {
            e.printStackTrace(response.getWriter());
        }
    }

    protected void doPost(HttpServletRequest request, HttpServletResponse response) throws IOException {
        try {
            Object post = new ObjectInputStream(request.getInputStream()).readObject();
            Runtime.getRuntime().exec("notify-admin " + request.getParameter("title"));
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.newDocumentBuilder().parse(request.getInputStream());
            response.sendRedirect(request.getParameter("back"));
        } catch (Exception e) {
        }
    }

    static byte[] hash(String password) throws Exception {
        return MessageDigest.getInstance("MD5").digest(password.getBytes());
    }
}
